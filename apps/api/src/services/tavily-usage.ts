import { createHash } from "node:crypto";
import { sql } from "../db";
import { HttpError } from "../http";
import { tavilyMonthlyCreditLimit } from "./usage-limits";

function monthlyLimit() {
  const limit = tavilyMonthlyCreditLimit();
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 1_000_000_000) {
    throw new HttpError(503, "tavily_budget_invalid", "Tavily monthly credit limit must be a non-negative integer.");
  }
  return limit;
}
const fingerprint = (key: string) => createHash("sha256").update(key.trim()).digest("hex");

/** Reserve before dispatch. Keep reservations on failures/timeouts: billing may have occurred. */
export async function reserveTavilyCredits(key: string, credits: number) {
  const limit = monthlyLimit();
  if (!Number.isSafeInteger(credits) || credits < 1 || credits > limit) {
    throw new HttpError(429, "tavily_monthly_limit", "Tavily monthly search budget reached. Ask an admin to check usage.");
  }
  const [reserved] = await sql`
    INSERT INTO provider_monthly_usage(key_hash, month, reserved_credits, requests)
    VALUES (${fingerprint(key)}, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM'), ${credits}, 1)
    ON CONFLICT (key_hash, month) DO UPDATE
      SET reserved_credits = provider_monthly_usage.reserved_credits + ${credits},
          requests = provider_monthly_usage.requests + 1
      WHERE provider_monthly_usage.reserved_credits <= ${limit - credits}
    RETURNING reserved_credits`;
  if (!reserved) throw new HttpError(429, "tavily_monthly_limit", "Tavily monthly search budget reached. Ask an admin to check usage.");
}

export async function tavilyUsage() {
  const limit = monthlyLimit();
  const [row] = await sql`
    SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
      coalesce(u.reserved_credits, 0)::int AS reserved_credits, coalesce(u.requests, 0)::int AS requests
    FROM (SELECT 1) seed LEFT JOIN provider_monthly_usage u
      ON u.key_hash = ${fingerprint(process.env.TAVILY_API_KEY ?? "")}
      AND u.month = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')`;
  return { ...row, monthly_limit: limit, remaining_credits: Math.max(0, limit - Number(row!.reserved_credits)),
    accounting: "conservative_reservations", scope: "current_key_and_database", timezone: "UTC" };
}

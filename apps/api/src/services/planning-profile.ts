import type { PlanningProfile, PlanningProfileValues } from "@wibez/core";
import { sql } from "../db";

/**
 * The member's account-wide planning profile (user_planning_profiles, 0033),
 * from the first-run questions. Like the group limits, every function takes
 * the caller's own id and nothing else: no route returns anyone else's
 * profile. The ranking engine is the only other reader (suggestion-ranking.ts).
 */

const COLUMNS = sql`region, home_station, travel_modes, budget_comfort_cents, budget_limit_cents,
  halal_required, priorities, weekday_late_ok, created_at, updated_at`;

type Row = Omit<PlanningProfile, "created_at" | "updated_at"> & { created_at: Date | string; updated_at: Date | string };
const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : v);
const present = (r: Row): PlanningProfile => ({ ...r, created_at: iso(r.created_at), updated_at: iso(r.updated_at) });

export async function readOwnPlanningProfile(userId: string): Promise<PlanningProfile | null> {
  const [row] = await sql<Row[]>`SELECT ${COLUMNS} FROM user_planning_profiles WHERE user_id = ${userId}::uuid`;
  return row ? present(row) : null;
}

export async function upsertOwnPlanningProfile(userId: string, v: PlanningProfileValues): Promise<PlanningProfile> {
  const [row] = await sql<Row[]>`
    INSERT INTO user_planning_profiles (user_id, region, home_station, travel_modes, budget_comfort_cents,
      budget_limit_cents, halal_required, priorities, weekday_late_ok)
    VALUES (${userId}::uuid, ${v.region}, ${v.home_station}, ${v.travel_modes}::text[], ${v.budget_comfort_cents},
      ${v.budget_limit_cents}, ${v.halal_required}, ${v.priorities}::text[], ${v.weekday_late_ok})
    ON CONFLICT (user_id) DO UPDATE SET
      region = EXCLUDED.region, home_station = EXCLUDED.home_station, travel_modes = EXCLUDED.travel_modes,
      budget_comfort_cents = EXCLUDED.budget_comfort_cents, budget_limit_cents = EXCLUDED.budget_limit_cents,
      halal_required = EXCLUDED.halal_required, priorities = EXCLUDED.priorities,
      weekday_late_ok = EXCLUDED.weekday_late_ok, updated_at = now()
    RETURNING ${COLUMNS}`;
  return present(row!);
}

export async function deleteOwnPlanningProfile(userId: string): Promise<boolean> {
  return (await sql`DELETE FROM user_planning_profiles WHERE user_id = ${userId}::uuid RETURNING user_id`).length > 0;
}

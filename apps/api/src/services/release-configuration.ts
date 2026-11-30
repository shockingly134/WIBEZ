import { createPrivateKey } from "node:crypto";

export type ReleaseCheck = { code: string; status: "pass" | "fail" | "warn"; message: string };
export const RELEASE_PROJECT = "wibezhackathon";

/** Offline checks only. Results contain fixed messages, never configuration values.
 * Parsing a key proves neither its service-account ownership nor live access. */
export function checkReleaseConfiguration(
  values: Record<string, string | undefined>,
  projects: { client: string; hosting: string },
): ReleaseCheck[] {
  const checks: ReleaseCheck[] = [];
  const value = (name: string) => values[name]?.trim() ?? "";
  const check = (code: string, pass: boolean, message: string) =>
    checks.push({ code, status: pass ? "pass" : "fail", message });
  check("production_mode", value("NODE_ENV") === "production", "NODE_ENV must be production for this release check.");
  check("development_auth", value("ALLOW_DEV_AUTH") !== "true", "Development impersonation must be disabled.");
  check("search_fixtures", value("SEARCH_FIXTURES_ENABLED") !== "true", "Production must use real retrieval, not development fixtures.");

  let database: URL | undefined;
  try { database = new URL(value("DATABASE_URL")); } catch { /* Report no URL/driver text. */ }
  check("database_url", !!database?.hostname && ["postgres:", "postgresql:"].includes(database.protocol), "A valid PostgreSQL DATABASE_URL is required.");
  if (database && ["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)) {
    checks.push({ code: "local_database", status: "warn", message: "This is a local database snapshot, not a hosted database acceptance check." });
  }
  check("auth_secret", value("AUTH_SECRET").length >= 32, "AUTH_SECRET must contain at least 32 characters; use a randomly generated secret.");
  check("scheduler_secret", value("JOBS_TOKEN").length >= 32, "JOBS_TOKEN must contain at least 32 characters; use a separate random scheduler secret.");
  check("separate_secrets", !value("AUTH_SECRET") || value("AUTH_SECRET") !== value("JOBS_TOKEN"), "Authentication and Scheduler must use different secrets.");

  const origins = value("CORS_ORIGINS").split(",").map(v => v.trim()).filter(Boolean);
  const validOrigin = (origin: string) => {
    try {
      const url = new URL(origin);
      return url.protocol === "https:" && url.origin === origin && !url.username && !url.password;
    } catch { return false; }
  };
  check("cors_origins", origins.length > 0 && origins.every(validOrigin), "CORS_ORIGINS must list exact HTTPS origins, without paths, credentials, wildcards or trailing slashes.");
  check("client_project", projects.client === RELEASE_PROJECT, "Shared Firebase web configuration must use the agreed release project.");
  check("hosting_project", projects.hosting === RELEASE_PROJECT, "Firebase CLI default must use the agreed release project.");
  check("admin_project", value("FIREBASE_PROJECT_ID") === RELEASE_PROJECT, "Firebase Admin must use the agreed release project; never relabel existing credentials.");
  const mode = values.FIREBASE_AUTH_CREDENTIAL_MODE ?? "certificate";
  check("admin_credential_mode", ["certificate", "adc"].includes(mode), "Firebase credential mode must be explicitly adc or certificate (the legacy default).");
  const targetAccount = (email: string) => /^[^@\s]+@wibezhackathon\.iam\.gserviceaccount\.com$/.test(email);
  if (mode === "adc") {
    check("adc_no_legacy_key", !value("FIREBASE_CLIENT_EMAIL") && !value("FIREBASE_PRIVATE_KEY"), "Cloud Run ADC must not include legacy Firebase certificate credentials.");
    check("adc_no_key_file", !value("GOOGLE_APPLICATION_CREDENTIALS"), "Cloud Run ADC must use its attached identity, not a credentials-file override.");
    check("runtime_service_account", targetAccount(value("FIREBASE_RUNTIME_SERVICE_ACCOUNT")), "Declare the intended user-managed runtime service account in the agreed project; confirm the actual Cloud Run attachment separately.");
    checks.push({ code: "adc_attachment", status: "warn", message: "Offline ADC configuration cannot prove the service account exists, is attached, has permissions or can authenticate." });
  } else if (mode === "certificate") {
    check("admin_email", targetAccount(value("FIREBASE_CLIENT_EMAIL")), "Use an actual service account from the agreed release project.");
    let keyValid = false;
    try {
      keyValid = createPrivateKey(value("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n")).asymmetricKeyType === "rsa";
    } catch { /* OpenSSL messages may include supplied input; never expose them. */ }
    check("admin_private_key", keyValid, "Firebase Admin private key must be a parseable RSA private key; this does not prove live ownership or permission.");
  }

  const cap = values.TAVILY_MONTHLY_CREDIT_LIMIT ?? "100";
  const validCap = /^\d+$/.test(cap) && Number.isSafeInteger(Number(cap)) && Number(cap) <= 1_000_000_000;
  check("tavily_budget", validCap, "Tavily credit limit must be a nonnegative integer within the supported range.");
  if (value("PLAN_SUGGESTIONS_ENABLED") === "true") {
    check("tavily_key", !!value("TAVILY_API_KEY"), "Enabled suggestions require a server-only Tavily key.");
    check("tavily_demo_capacity", validCap && Number(cap) > 0, "A zero Tavily cap safely blocks retrieval but cannot support a live search demo.");
  } else {
    checks.push({ code: "suggestions_disabled", status: "warn", message: "Suggestions are disabled; the live planning demo will be unavailable." });
  }
  checks.push({ code: "live_acceptance", status: "warn", message: "Offline checks do not verify credentials remotely, token revocation, remaining provider credits, migrations, Scheduler delivery or the hosted journey." });
  return checks;
}

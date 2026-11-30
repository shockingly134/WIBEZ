import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkReleaseConfiguration } from "./release-configuration";

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const projects = { client: "wibezhackathon", hosting: "wibezhackathon" };
const ready = () => ({ NODE_ENV: "production", DATABASE_URL: "postgresql://synthetic:password@db.example.test/wibez",
  AUTH_SECRET: "a".repeat(40), JOBS_TOKEN: "b".repeat(40), CORS_ORIGINS: "https://wibez.example.test",
  FIREBASE_PROJECT_ID: "wibezhackathon", FIREBASE_CLIENT_EMAIL: "synthetic@wibezhackathon.iam.gserviceaccount.com",
  FIREBASE_PRIVATE_KEY: privateKey, PLAN_SUGGESTIONS_ENABLED: "true", TAVILY_API_KEY: "synthetic-key",
  TAVILY_MONTHLY_CREDIT_LIMIT: "10" });
const failures = (values: Record<string, string | undefined>) => checkReleaseConfiguration(values, projects).filter(c => c.status === "fail").map(c => c.code);

describe("offline release configuration", () => {
  const adc = () => ({ ...ready(), FIREBASE_AUTH_CREDENTIAL_MODE: "adc", FIREBASE_CLIENT_EMAIL: "", FIREBASE_PRIVATE_KEY: "",
    FIREBASE_RUNTIME_SERVICE_ACCOUNT: "wibez-api@wibezhackathon.iam.gserviceaccount.com" });
  it("accepts keyless Cloud Run preparation while distinguishing it from verified runtime identity", () => {
    expect(failures(adc())).toEqual([]);
    expect(checkReleaseConfiguration(adc(), projects)).toContainEqual(expect.objectContaining({ code: "adc_attachment", status: "warn" }));
  });
  it("rejects old certificates, credential-file overrides and wrong ADC service accounts", () => {
    expect(failures({ ...adc(), FIREBASE_PRIVATE_KEY: "old-key" })).toContain("adc_no_legacy_key");
    expect(failures({ ...adc(), GOOGLE_APPLICATION_CREDENTIALS: "/synthetic/old-project.json" })).toContain("adc_no_key_file");
    expect(failures({ ...adc(), FIREBASE_RUNTIME_SERVICE_ACCOUNT: "api@old-project.iam.gserviceaccount.com" })).toContain("runtime_service_account");
    expect(failures({ ...adc(), FIREBASE_AUTH_CREDENTIAL_MODE: "typo" })).toContain("admin_credential_mode");
  });
  it("accepts a consistent snapshot but still requires explicit live acceptance", () => {
    expect(failures(ready())).toEqual([]);
    expect(checkReleaseConfiguration(ready(), projects)).toContainEqual(expect.objectContaining({ code: "live_acceptance", status: "warn" }));
  });
  it("rejects relabelled project credentials even if the project id matches", () => {
    expect(failures({ ...ready(), FIREBASE_CLIENT_EMAIL: "synthetic@old-project.iam.gserviceaccount.com" })).toContain("admin_email");
    expect(failures({ ...ready(), FIREBASE_PROJECT_ID: "old-project" })).toContain("admin_project");
    expect(checkReleaseConfiguration(ready(), { client: "old-project", hosting: "old-project" }).filter(c => c.status === "fail").map(c => c.code)).toEqual(["client_project", "hosting_project"]);
  });
  it.each(["https://app.example.test/", "https://app.example.test/path", "*", "http://app.example.test", "https://user:pass@app.example.test"])("rejects invalid browser origin %s", origin => {
    expect(failures({ ...ready(), CORS_ORIGINS: origin })).toContain("cors_origins");
  });
  it("requires production settings and separate bounded secrets", () => {
    expect(failures({ ...ready(), NODE_ENV: "development", ALLOW_DEV_AUTH: "true", SEARCH_FIXTURES_ENABLED: "true", AUTH_SECRET: "short", JOBS_TOKEN: "short" })).toEqual(expect.arrayContaining(["production_mode", "development_auth", "search_fixtures", "auth_secret", "scheduler_secret", "separate_secrets"]));
  });
  it.each(["", "-1", "1.5", "NaN", "1000000001"])("rejects malformed/unsupported budgets %s", cap => {
    expect(failures({ ...ready(), TAVILY_MONTHLY_CREDIT_LIMIT: cap })).toContain("tavily_budget");
  });
  it("distinguishes a safe search kill switch from a functioning live demo", () => {
    expect(failures({ ...ready(), TAVILY_MONTHLY_CREDIT_LIMIT: "0" })).toEqual(["tavily_demo_capacity"]);
    expect(failures({ ...ready(), TAVILY_API_KEY: "", PLAN_SUGGESTIONS_ENABLED: "false", TAVILY_MONTHLY_CREDIT_LIMIT: "0" })).toEqual([]);
  });
  it("accepts escaped key newlines but never emits keys, URLs, credentials or parser errors", () => {
    expect(failures({ ...ready(), FIREBASE_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n") })).toEqual([]);
    const marker = "synthetic-private-input-never-display";
    const result = checkReleaseConfiguration(Object.fromEntries(Object.keys(ready()).map(key => [key, marker])), projects);
    expect(JSON.stringify(result)).not.toContain(marker);
    expect(JSON.stringify(checkReleaseConfiguration(ready(), projects))).not.toContain(privateKey);
  });
});

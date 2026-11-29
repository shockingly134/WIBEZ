import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { firebasePublicConfig } from "@wibez/core";
import { loadRootEnv } from "@wibez/core/node";
import { checkReleaseConfiguration } from "../services/release-configuration";

// In a secret-injected environment, prevent fallback to a developer's local file.
if (!process.argv.includes("--no-local-env")) loadRootEnv();
let hosting = "";
try { hosting = JSON.parse(readFileSync(resolve(__dirname, "../../../../.firebaserc"), "utf8")).projects?.default ?? ""; }
catch { /* Missing/malformed public config becomes a fixed-message failure. */ }
const checks = checkReleaseConfiguration(process.env, { client: firebasePublicConfig.projectId, hosting });
console.info("Offline production configuration check; no providers contacted and no values displayed.");
for (const item of checks) console.info(`${item.status.toUpperCase()} ${item.code}: ${item.message}`);
process.exitCode = checks.some(item => item.status === "fail") ? 1 : 0;

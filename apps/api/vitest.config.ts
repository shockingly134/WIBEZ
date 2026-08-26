import { defineConfig } from "vitest/config";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// The queue tests exercise the real Postgres state machine. Inlined rather
// than imported from @wibez/core: Vite loads this config as native ESM, where
// the package's extensionless source imports do not resolve.
const envFile = resolve(__dirname, "../../.env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]!] === undefined) {
      process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
    }
  }
}

// The route tests drive the real app through the dev account switcher.
process.env.ALLOW_DEV_AUTH = "true";

export default defineConfig({
  test: { include: ["src/**/*.test.ts"], hookTimeout: 30_000, testTimeout: 30_000 },
});

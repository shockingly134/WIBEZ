import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The queue state machine lives in Postgres, so these tests need a real
// database. Load the repo-root .env so `pnpm test` works without ceremony;
// CI sets DATABASE_URL directly.
if (!process.env.DATABASE_URL) {
  try {
    const env = readFileSync(resolve(__dirname, "../../.env"), "utf8");
    for (const line of env.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
    }
  } catch {
    // no .env — the test file reports the missing DATABASE_URL itself
  }
}

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"], hookTimeout: 30_000, testTimeout: 30_000,
    // Creates the least-privilege test roles once, before any suite runs.
    globalSetup: ["src/__tests__/global-setup.ts"],
  },
});

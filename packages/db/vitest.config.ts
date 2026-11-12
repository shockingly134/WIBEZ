import { defineConfig } from "vitest/config";
import { loadTestEnvironment } from "../../scripts/test-environment.mjs";

loadTestEnvironment();
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"], hookTimeout: 30_000, testTimeout: 30_000,
    // Creates the least-privilege test roles once, before any suite runs.
    globalSetup: ["src/__tests__/global-setup.ts"],
  },
});

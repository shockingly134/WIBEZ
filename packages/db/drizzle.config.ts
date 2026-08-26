import { defineConfig } from "drizzle-kit";
import { loadRootEnv } from "@wibez/core/node";

// `pnpm db:seed` reads the repo-root .env; `pnpm db:migrate` used to not, so it
// failed with "Please provide required params for Postgres driver" on a machine
// where everything else worked.
loadRootEnv();

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});

import { defineConfig } from "drizzle-kit";
import { requireRootEnv } from "@wibez/core/node";

// Without this, a checkout with no .env fails as
// "Please provide required params for Postgres driver: [x] url: undefined",
// which names neither the variable nor the file and sends you reading the
// database config instead of creating the file that is missing.
requireRootEnv("DATABASE_URL");

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});

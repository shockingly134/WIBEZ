import { resolve } from "node:path";
import { requireRootEnv } from "@wibez/core/node";
import { migrateDatabase } from "./migration-runner";

requireRootEnv("DATABASE_URL");
migrateDatabase(process.env.DATABASE_URL!, resolve(__dirname, "../migrations"))
  .catch(error => { console.error(error); process.exitCode = 1; });

import { integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";

/** Server-only conservative credit reservations; never stores keys or queries. */
export const providerMonthlyUsage = pgTable("provider_monthly_usage", {
  keyHash: text("key_hash").notNull(),
  month: text("month").notNull(),
  reservedCredits: integer("reserved_credits").notNull().default(0),
  requests: integer("requests").notNull().default(0),
}, table => ({ pk: primaryKey({ columns: [table.keyHash, table.month] }) }));

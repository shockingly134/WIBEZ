import { pgTable, uuid, varchar, text, boolean, integer, jsonb, timestamp, primaryKey, uniqueIndex, index, unique } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// AI-suggested plan options (docs/PLAN-SUGGESTIONS.md). Foreign keys, CHECK
// constraints and the live-member triggers are hand-written in migration
// 0032_plan_suggestions. Like assistant-schema, this module stays independent
// of schema.ts to avoid circular imports.

/** One "ask W for options" request and its versions. */
export const suggestionSets = pgTable("suggestion_sets", {
  id:                   uuid("id").primaryKey().defaultRandom(),
  group_id:             uuid("group_id").notNull(),
  created_by:           uuid("created_by").notNull(),
  client_nonce:         uuid("client_nonce"),
  /** generating · ready · failed · shared · chosen */
  status:               varchar("status", { length: 12 }).notNull().default("generating"),
  /** The version shown; 0 until the first run succeeds. */
  current_version:      integer("current_version").notNull().default(0),
  /** The version a run is producing now; null when idle. */
  generating_version:   integer("generating_version"),
  generating_stage:     varchar("generating_stage", { length: 20 }),
  generating_since:     timestamp("generating_since", { withTimezone: true }),
  refinements_used:     integer("refinements_used").notNull().default(0),
  /** The creator's own words: personal data, purged on account deletion. */
  description:          varchar("description", { length: 300 }),
  refine_prompt:        varchar("refine_prompt", { length: 300 }),
  /** Per head, integer cents. */
  budget_cap_cents:     integer("budget_cap_cents"),
  headcount:            integer("headcount").notNull(),
  /** The creator's chosen times. Stored for the creator; never sent out. */
  windows:              jsonb("windows").notNull(),
  /** Singapore dates derived from `windows` — the only time data sent out. */
  candidate_dates:      jsonb("candidate_dates").notNull(),
  activity_hint:        varchar("activity_hint", { length: 50 }),
  failure_reason:       varchar("failure_reason", { length: 200 }),
  last_error:           varchar("last_error", { length: 200 }),
  shared_at:            timestamp("shared_at", { withTimezone: true }),
  shared_message_id:    uuid("shared_message_id"),
  request_id:           uuid("request_id"),
  chosen_suggestion_id: uuid("chosen_suggestion_id"),
  created_at:           timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:           timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  id_group: unique("suggestion_sets_id_group_unique").on(t.id, t.group_id),
  nonce: uniqueIndex("suggestion_sets_client_nonce_key").on(t.group_id, t.created_by, t.client_nonce).where(sql`client_nonce IS NOT NULL`),
  shared_idx: index("suggestion_sets_group_shared_idx").on(t.group_id, t.shared_at),
  creator_idx: index("suggestion_sets_creator_idx").on(t.created_by),
}));

/** One verified option. Rows are only ever written after the gate passes them. */
export const suggestions = pgTable("suggestions", {
  id:              uuid("id").primaryKey().defaultRandom(),
  set_id:          uuid("set_id").notNull(),
  version:         integer("version").notNull(),
  position:        integer("position").notNull(),
  /** The host run that produced it: run → host_actions → queries and result hashes. */
  run_id:          uuid("run_id"),
  title:           varchar("title", { length: 80 }).notNull(),
  activity_type:   varchar("activity_type", { length: 40 }).notNull(),
  venue_name:      varchar("venue_name", { length: 120 }).notNull(),
  area:            varchar("area", { length: 60 }),
  price_min_cents: integer("price_min_cents"),
  price_max_cents: integer("price_max_cents"),
  over_budget:     boolean("over_budget").notNull().default(false),
  /** not_checked · hours_listed — there is no "available". */
  availability:    varchar("availability", { length: 12 }).notNull().default("not_checked"),
  hours_snippet:   varchar("hours_snippet", { length: 200 }),
  source_url:      text("source_url").notNull(),
  source_title:    varchar("source_title", { length: 300 }),
  /** sha256 of the exact result text the gate checked. */
  source_sha256:   varchar("source_sha256", { length: 64 }).notNull(),
  checked_at:      timestamp("checked_at", { withTimezone: true }).notNull(),
  why_it_fits:     varchar("why_it_fits", { length: 240 }).notNull(),
  removed_at:      timestamp("removed_at", { withTimezone: true }),
  created_at:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  slot: uniqueIndex("suggestions_set_version_position_key").on(t.set_id, t.version, t.position),
}));

export const suggestionReactions = pgTable("suggestion_reactions", {
  suggestion_id: uuid("suggestion_id").notNull(),
  user_id:       uuid("user_id").notNull(),
  /** up · down */
  reaction:      varchar("reaction", { length: 4 }).notNull(),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:    timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.suggestion_id, t.user_id] }),
  user_idx: index("suggestion_reactions_user_idx").on(t.user_id),
}));

/** Short-lived prepared sources for one browser model handoff. */
export const suggestionRunSources = pgTable("suggestion_run_sources", {
  run_id: uuid("run_id").notNull(),
  position: integer("position").notNull(),
  url: text("url").notNull(),
  title: varchar("title", { length: 300 }).notNull(),
  content: varchar("content", { length: 1500 }).notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.run_id, t.position] }) }));

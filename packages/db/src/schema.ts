import {
  pgTable, pgEnum, uuid, varchar, text, boolean, integer, smallint,
  numeric, jsonb, timestamp, date, doublePrecision, bigint,
  primaryKey, uniqueIndex, index, unique, foreignKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// ─────────────────────────────────────────────────────────────────────────────
// ENUMS
// ─────────────────────────────────────────────────────────────────────────────

export const userRoleEnum = pgEnum("user_role", ["member", "admin"]);

export const verificationKindEnum = pgEnum("verification_kind", ["phone", "selfie", "id"]);
export const verificationStatusEnum = pgEnum("verification_status", [
  "pending", "verified", "rejected",
]);

export const groupKindEnum = pgEnum("group_kind", ["invite", "matched"]);
export const memberRoleEnum = pgEnum("member_role", ["owner", "admin", "member"]);

export const requestSourceEnum = pgEnum("request_source", ["host", "manual"]);

/**
 * The 13 queue states. `held` is not in the ARCHITECTURE §3 column list but is
 * required by the §4 hard rule "group has an unresolved report → held", and is
 * what `held_reason` records.
 */
export const requestStatusEnum = pgEnum("request_status", [
  "draft", "voting", "queued", "under_review", "info_needed", "quoted",
  "accepted", "booked", "declined", "expired", "self_serve", "cancelled", "held",
]);

export const voteEnum = pgEnum("vote", ["in", "out", "maybe"]);

export const quoteStatusEnum = pgEnum("quote_status", [
  "sent", "accepted", "rejected", "expired", "superseded",
]);
export const bookingStatusEnum = pgEnum("booking_status", [
  "pending", "confirmed", "cancelled",
]);

export const paymentKindEnum = pgEnum("payment_kind", ["deposit", "booking_fee", "activity"]);
export const paymentRailEnum = pgEnum("payment_rail", ["card_hold", "paynow", "card"]);
export const paymentStatusEnum = pgEnum("payment_status", [
  "pending", "authorized", "captured", "failed", "refunded", "cancelled",
]);

/**
 * Expense splitting — the money splitter.
 *
 * All six modes are declared now even though the first release ships on a
 * subset: a new enum value cannot be used in the same transaction that adds it,
 * and the set is known.
 */
export const expenseSplitModeEnum = pgEnum("expense_split_mode", [
  "equal", "exact", "percent", "shares", "adjustment", "itemised",
]);

/**
 * Who collected the money, which decides whether the expense is a debt at all.
 *
 *   'member' — one member paid and the others owe them. WIBEZ takes no custody.
 *   'wibez'  — each member paid WIBEZ directly. No member-to-member debt exists,
 *              so these expenses stay out of the ledger entirely.
 */
export const expenseCollectorEnum = pgEnum("expense_collector", ["member", "wibez"]);

export const settlementStatusEnum = pgEnum("settlement_status", [
  "claimed", "confirmed", "disputed", "cancelled",
]);

export const payoutProxyKindEnum = pgEnum("payout_proxy_kind", ["mobile", "uen"]);

export const postKindEnum = pgEnum("post_kind", ["recap", "open_event"]);
export const postVisibilityEnum = pgEnum("post_visibility", ["public", "groups"]);
export const eventInterestStatusEnum = pgEnum("event_interest_status", [
  "interested", "joined",
]);

export const matchPoolStatusEnum = pgEnum("match_pool_status", [
  "waiting", "matched", "paused",
]);

export const attendanceOutcomeEnum = pgEnum("attendance_outcome", [
  "attended", "no_show", "excused",
]);
export const attendanceMethodEnum = pgEnum("attendance_method", ["admin", "self", "qr"]);

export const reportStatusEnum = pgEnum("report_status", [
  "open", "investigating", "resolved", "dismissed",
]);

/** A host run's life — migration 0017. Everything after `running` is terminal. */
export const hostRunStatusEnum = pgEnum("host_run_status", [
  "queued", "running", "clarifying", "succeeded", "failed", "stale", "cancelled",
]);
export const hostRunModeEnum = pgEnum("host_run_mode", ["create", "update"]);

// ─────────────────────────────────────────────────────────────────────────────
// IDENTITY
// ─────────────────────────────────────────────────────────────────────────────

/** Historical date of birth is nullable and is not collected in the beta. */
export const users = pgTable("users", {
  id:           uuid("id").primaryKey().defaultRandom(),
  /** Null for accounts created by email OTP — Firebase owns phone auth only. */
  firebase_uid: varchar("firebase_uid", { length: 128 }),
  phone:        varchar("phone", { length: 20 }),
  email:        varchar("email", { length: 320 }),
  email_verified_at: timestamp("email_verified_at", { withTimezone: true }),
  display_name: varchar("display_name", { length: 60 }).notNull(),
  avatar_url:   text("avatar_url"),
  dob:          date("dob"),
  password_hash: text("password_hash"),
  password_changed_at: timestamp("password_changed_at", { withTimezone: true }),
  role:         userRoleEnum("role").notNull().default("member"),
  skip_headcount_confirmation: boolean("skip_headcount_confirmation").notNull().default(false),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deleted_at:   timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({
  firebase_uid_key: uniqueIndex("users_firebase_uid_key").on(t.firebase_uid),
  phone_key:        uniqueIndex("users_phone_key").on(t.phone),
  role_idx:         index("users_role_idx").on(t.role),
}));

/**
 * A one-time code emailed to somebody signing in.
 *
 * The code itself is never stored — only an HMAC of it, keyed by a server-side
 * secret, so a stolen database is not a list of live codes. Six digits is a
 * small space; what protects it is the expiry, the attempt cap and the request
 * limits in `packages/core/src/auth-otp.ts`.
 */
export const authCodes = pgTable("auth_codes", {
  purpose: varchar("purpose", { length: 16 }).notNull().default("registration"),
  id:         uuid("id").primaryKey().defaultRandom(),
  email:      varchar("email", { length: 320 }).notNull(),
  code_hash:  varchar("code_hash", { length: 64 }).notNull(),
  attempts:   integer("attempts").notNull().default(0),
  expires_at: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumed_at: timestamp("consumed_at", { withTimezone: true }),
  /** Rate limiting only. Never shown to anybody, never joined to a user. */
  request_ip: varchar("request_ip", { length: 45 }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  email_idx: index("auth_codes_email_idx").on(t.email, t.created_at),
  ip_idx:    index("auth_codes_ip_idx").on(t.request_ip, t.created_at),
}));

/**
 * A signed-in session.
 *
 * The token is a random 32 bytes that exists only in the client's cookie or
 * keychain; this row holds its SHA-256. Revoking is a row update, which is the
 * whole reason sessions are in the database rather than a self-contained JWT —
 * a stolen JWT cannot be taken back.
 */
export const sessions = pgTable("sessions", {
  id:           uuid("id").primaryKey().defaultRandom(),
  user_id:      uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token_hash:   varchar("token_hash", { length: 64 }).notNull(),
  user_agent:   varchar("user_agent", { length: 200 }),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  last_seen_at: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  expires_at:   timestamp("expires_at", { withTimezone: true }).notNull(),
  revoked_at:   timestamp("revoked_at", { withTimezone: true }),
}, (t) => ({
  token_key: uniqueIndex("sessions_token_hash_key").on(t.token_hash),
  user_idx:  index("sessions_user_idx").on(t.user_id),
}));

export const profiles = pgTable("profiles", {
  user_id:       uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  bio:           text("bio"),
  neighbourhood: varchar("neighbourhood", { length: 100 }),
  languages:     text("languages").array().notNull().default([]),
  interests:     text("interests").array().notNull().default([]),
  availability:  jsonb("availability").notNull().default({}),
}, (t) => ({
  neighbourhood_idx: index("profiles_neighbourhood_idx").on(t.neighbourhood),
}));

/**
 * Feeds matchmaking only. Unused until v0.2.
 *
 * ARCHITECTURE §3 specifies `vector vector(16)`. It is stored as jsonb until
 * matchmaking is actually built: pgvector is fine on Neon but not on a stock
 * Homebrew Postgres 16, and making local dev depend on an extension nothing
 * reads until v0.2 is a bad trade. The v0.2 migration swaps the column type.
 */
export const personality = pgTable("personality", {
  user_id:      uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  quiz_version: smallint("quiz_version").notNull(),
  traits:       jsonb("traits").notNull().default({}),
  /** The raw answers, so a changed quiz can re-score what people already gave. */
  answers:      jsonb("answers").notNull().default({}),
  vector:       jsonb("vector"),
  completed_at: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const verifications = pgTable("verifications", {
  id:          uuid("id").primaryKey().defaultRandom(),
  user_id:     uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind:        verificationKindEnum("kind").notNull(),
  status:      verificationStatusEnum("status").notNull().default("pending"),
  verified_at: timestamp("verified_at", { withTimezone: true }),
  created_at:  timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  user_kind_key: uniqueIndex("verifications_user_kind_key").on(t.user_id, t.kind),
}));

// ─────────────────────────────────────────────────────────────────────────────
// VENUES — `bookable` drives the "what we can book" list (PRODUCT §6)
// ─────────────────────────────────────────────────────────────────────────────

export const venues = pgTable("venues", {
  id:            uuid("id").primaryKey().defaultRandom(),
  name:          varchar("name", { length: 200 }).notNull(),
  address:       varchar("address", { length: 500 }).notNull(),
  neighbourhood: varchar("neighbourhood", { length: 100 }),
  lat:           doublePrecision("lat"),
  lng:           doublePrecision("lng"),
  activity_type: varchar("activity_type", { length: 50 }).notNull(),
  external_ref:  varchar("external_ref", { length: 200 }),
  bookable:      boolean("bookable").notNull().default(false),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  bookable_idx: index("venues_bookable_idx").on(t.bookable, t.activity_type),
}));

// ─────────────────────────────────────────────────────────────────────────────
// GROUPS
// ─────────────────────────────────────────────────────────────────────────────

export const groups = pgTable("groups", {
  id:            uuid("id").primaryKey().defaultRandom(),
  name:          varchar("name", { length: 100 }).notNull(),
  avatar_url:    text("avatar_url"),
  kind:          groupKindEnum("kind").notNull().default("invite"),
  created_by:    uuid("created_by").notNull().references(() => users.id),
  neighbourhood: varchar("neighbourhood", { length: 100 }),
  /** Off for new groups (0029): an owner or admin turns the AI host on in
   *  group settings. Groups created before 0029 keep the value they had. */
  host_enabled:  boolean("host_enabled").notNull().default(false),
  /** A matched group's first meet carries extra rules until it has happened. */
  first_meet_done: boolean("first_meet_done").notNull().default(false),
  /** Off by default: simplification changes who pays whom, which is the group's
   *  call and not ours. */
  simplify_debts: boolean("simplify_debts").notNull().default(false),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  archived_at:   timestamp("archived_at", { withTimezone: true }),
}, (t) => ({
  created_by_idx: index("groups_created_by_idx").on(t.created_by),
}));

export const groupMembers = pgTable("group_members", {
  group_id:            uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  user_id:             uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role:                memberRoleEnum("role").notNull().default("member"),
  notifications_muted: boolean("notifications_muted").notNull().default(false),
  joined_at:           timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  left_at:             timestamp("left_at", { withTimezone: true }),
  /** Set when an owner or admin removed them, as distinct from leaving. A
   *  removed member rejoins only through an invite made after the removal
   *  (ADR06); clearing these is part of rejoining. */
  removed_at:          timestamp("removed_at", { withTimezone: true }),
  removed_by:          uuid("removed_by").references(() => users.id),
}, (t) => ({
  pk:           primaryKey({ columns: [t.group_id, t.user_id] }),
  user_idx:     index("group_members_user_idx").on(t.user_id),
  one_owner: uniqueIndex("group_members_one_owner").on(t.group_id).where(sql`${t.role} = 'owner' AND ${t.left_at} IS NULL`),
}));

/**
 * A member's private planning limits for one group (0027). Only the member
 * reads or writes their own row, and only the planning solver consumes it; no
 * route returns it to anybody else. The row dies with the membership: a
 * trigger on group_members deletes it when `left_at` is set (leaving, removal,
 * account deletion), and the composite foreign key cascades a hard delete.
 * CHECK constraints and the live-member guard are in the hand-written SQL.
 */
export const memberPlanningConstraints = pgTable("member_planning_constraints", {
  group_id:             uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  user_id:              uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  halal_required:       boolean("halal_required").notNull().default(false),
  budget_limit_cents:   integer("budget_limit_cents"),
  budget_comfort_cents: integer("budget_comfort_cents"),
  has_car:              boolean("has_car").notNull().default(false),
  /** A station code or planning-area name, never an address. */
  home_station:         varchar("home_station", { length: 40 }),
  travel_comfort_min:   integer("travel_comfort_min").notNull().default(30),
  weekday_late_ok:      boolean("weekday_late_ok").notNull().default(true),
  priority_factor:      text("priority_factor"),
  created_at:           timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:           timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.group_id, t.user_id] }),
  user_idx: index("member_planning_constraints_user_idx").on(t.user_id),
  membership_fk: foreignKey({ name: "member_planning_constraints_membership_fk", columns: [t.group_id, t.user_id], foreignColumns: [groupMembers.group_id, groupMembers.user_id] }).onDelete("cascade"),
}));

/**
 * A member's account-wide planning profile, from the first-run questions. The
 * default for every group where they set no limits of their own. Sealed: only
 * the member (through /me/planning-profile) and the ranking engine read it.
 * Address, food notes beyond halal and free text stay on the device.
 * CHECK constraints are in the hand-written SQL (0033).
 */
export const userPlanningProfiles = pgTable("user_planning_profiles", {
  user_id:              uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  region:               varchar("region", { length: 12 }).notNull(),
  home_station:         varchar("home_station", { length: 40 }),
  travel_modes:         text("travel_modes").array().notNull().default(sql`'{}'::text[]`),
  budget_comfort_cents: integer("budget_comfort_cents"),
  budget_limit_cents:   integer("budget_limit_cents"),
  halal_required:       boolean("halal_required").notNull().default(false),
  priorities:           text("priorities").array().notNull().default(sql`'{}'::text[]`),
  weekday_late_ok:      boolean("weekday_late_ok").notNull().default(true),
  created_at:           timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:           timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The primary growth mechanic. Short tokens, real expiry. */
export const groupInvites = pgTable("group_invites", {
  id:         uuid("id").primaryKey().defaultRandom(),
  group_id:   uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  token:      varchar("token", { length: 32 }).notNull(),
  created_by: uuid("created_by").notNull().references(() => users.id),
  expires_at: timestamp("expires_at", { withTimezone: true }).notNull(),
  max_uses:   integer("max_uses").notNull().default(20),
  use_count:  integer("use_count").notNull().default(0),
  revoked_at: timestamp("revoked_at", { withTimezone: true }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  token_key: uniqueIndex("group_invites_token_key").on(t.token),
  group_idx: index("group_invites_group_idx").on(t.group_id),
}));

/** Postgres knows the thread exists; Firestore holds the messages. */
export const threads = pgTable("threads", {
  id:             uuid("id").primaryKey().defaultRandom(),
  group_id:       uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  firestore_path: text("firestore_path").notNull(),
  created_at:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  group_key: uniqueIndex("threads_group_key").on(t.group_id),
}));

// ─────────────────────────────────────────────────────────────────────────────
// THE QUEUE
// ─────────────────────────────────────────────────────────────────────────────

export const activityRequests = pgTable("activity_requests", {
  id:                    uuid("id").primaryKey().defaultRandom(),
  group_id:              uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  created_by:            uuid("created_by").notNull().references(() => users.id),
  source:                requestSourceEnum("source").notNull().default("manual"),
  activity_type:         varchar("activity_type", { length: 50 }).notNull(),
  title:                 varchar("title", { length: 140 }).notNull(),
  description:           text("description"),
  /** [{ start, end, preference }] */
  preferred_windows:     jsonb("preferred_windows").notNull().default([]),
  headcount_requested:   integer("headcount_requested").notNull(),
  headcount_confirmed:   integer("headcount_confirmed").notNull().default(0),
  budget_per_head_cents: integer("budget_per_head_cents"),
  venue_preference:      varchar("venue_preference", { length: 200 }),
  notes:                 text("notes"),
  /** false → never enters the queue; the host helps them self-organise */
  needs_booking:         boolean("needs_booking").notNull().default(true),
  /** recomputed on every write and by the 15-min cron — see ARCHITECTURE §4 */
  priority_score:        numeric("priority_score", { precision: 6, scale: 5 }).notNull().default("0"),
  status:                requestStatusEnum("status").notNull().default("draft"),
  admin_id:              uuid("admin_id").references(() => users.id),
  /** Set rather than voted into being — see migration 0005. */
  decided_by:            uuid("decided_by").references(() => users.id),
  decided_at:            timestamp("decided_at", { withTimezone: true }),
  decline_reason:        text("decline_reason"),
  held_reason:           text("held_reason"),
  created_at:            timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  queued_at:             timestamp("queued_at", { withTimezone: true }),
  first_touched_at:      timestamp("first_touched_at", { withTimezone: true }),
  resolved_at:           timestamp("resolved_at", { withTimezone: true }),
  updated_at:            timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** Who finalises this plan. Starts as the creator and transfers independently
   *  of group ownership; the database fills it and requires an active member. */
  organiser_id:          uuid("organiser_id").notNull().references(() => users.id),
  /** Material version — see migration 0016. The database bumps it; a caller
   *  that writes it is asserting the version it read, not choosing a new one. */
  version:               integer("version").notNull().default(1),
  /** One create intent is one plan, however many times the client retries. */
  client_intent_id:      uuid("client_intent_id"),
  selected_window_index: integer("selected_window_index").notNull().default(0),
}, (t) => ({
  id_group_unique: unique("activity_requests_id_group_unique").on(t.id, t.group_id),
  intent_key:   uniqueIndex("activity_requests_intent_key").on(t.group_id, t.created_by, t.client_intent_id)
                  .where(sql`${t.client_intent_id} IS NOT NULL`),
  organiser_idx: index("activity_requests_organiser_idx").on(t.organiser_id),
  group_idx:    index("activity_requests_group_idx").on(t.group_id),
  /** the console's main read: open requests, highest score first */
  queue_idx:    index("activity_requests_queue_idx").on(t.status, t.priority_score),
  activity_idx: index("activity_requests_activity_idx").on(t.activity_type),
}));

export const requestVotes = pgTable("request_votes", {
  request_id:   uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  user_id:      uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  vote:         voteEnum("vote").notNull(),
  window_prefs: jsonb("window_prefs").notNull().default([]),
  voted_at:     timestamp("voted_at", { withTimezone: true }).notNull().defaultNow(),
  /** The plan version this vote is about. Stamped by the database; a vote on a
   *  superseded version is moved to `request_vote_history`, never counted. */
  plan_version: integer("plan_version").notNull(),
}, (t) => ({
  pk:          primaryKey({ columns: [t.request_id, t.user_id] }),
  request_idx: index("request_votes_request_idx").on(t.request_id),
}));

/**
 * What a plan said at each material version. Written by the database when a
 * plan is created and whenever a material edit bumps `version`; never updated.
 */
export const planRevisions = pgTable("plan_revisions", {
  request_id: uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  version:    integer("version").notNull(),
  snapshot:   jsonb("snapshot").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.request_id, t.version] }),
}));

/**
 * Every vote ever cast, changed, withdrawn or superseded — append-only.
 *
 * `request_votes` is the current answer; this is how it got there. No foreign
 * key to users, for the reason attendance has none: it outlives the voter.
 */
export const requestVoteHistory = pgTable("request_vote_history", {
  id:           uuid("id").primaryKey().defaultRandom(),
  request_id:   uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  user_id:      uuid("user_id").notNull(),
  plan_version: integer("plan_version").notNull(),
  vote:         voteEnum("vote").notNull(),
  window_prefs: jsonb("window_prefs").notNull().default([]),
  /** cast · changed · withdrawn · superseded */
  action:       varchar("action", { length: 12 }).notNull(),
  recorded_at:  timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  request_idx: index("request_vote_history_request_idx").on(t.request_id, t.recorded_at),
}));

// ─────────────────────────────────────────────────────────────────────────────
// QUOTES · BOOKINGS · RECEIPTS · PAYMENTS — money is always integer cents
// ─────────────────────────────────────────────────────────────────────────────

/** Each reservation consumes one daily allowance, including rejected/failed drafts. */
export const quoteRequests = pgTable("quote_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  request_id: uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  requested_by: uuid("requested_by").notNull().references(() => users.id),
  idempotency_key: uuid("idempotency_key").notNull(),
  revision_number: integer("revision_number").notNull(),
  status: text("status").notNull().default("preparing"),
  snapshot: jsonb("snapshot").notNull(),
  admin_note: text("admin_note"),
  system_prompt: text("system_prompt"),
  model_prompt: text("model_prompt"),
  response_schema: jsonb("response_schema"),
  evidence: jsonb("evidence"),
  model_output: jsonb("model_output"),
  model_source: text("model_source"),
  model_name: text("model_name"),
  error: text("error"),
  generation_claim: uuid("generation_claim").notNull().defaultRandom(),
  generation_version: integer("generation_version").notNull().default(1),
  quote_id: uuid("quote_id"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  intent_key: unique("quote_requests_intent_key").on(t.requested_by, t.idempotency_key),
  revision_key: unique("quote_requests_revision_key").on(t.request_id, t.revision_number),
  daily_idx: index("quote_requests_daily_idx").on(t.requested_by, t.created_at),
}));

/** The private organiser and admin conversation (migration 0043). Rows are append-only. */
export const planConversations = pgTable("plan_conversations", {
  request_id: uuid("request_id").primaryKey().references(() => activityRequests.id, { onDelete: "cascade" }),
  status:     text("status").notNull().default("closed"),
  opened_by:  uuid("opened_by").references(() => users.id),
  opened_at:  timestamp("opened_at", { withTimezone: true }),
  closed_by:  uuid("closed_by").references(() => users.id),
  closed_at:  timestamp("closed_at", { withTimezone: true }),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Change requests from the organiser; only the status, decision and a note redaction may change. */
export const planChangeSuggestions = pgTable("plan_change_suggestions", {
  id:                 uuid("id").primaryKey().defaultRandom(),
  request_id:         uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  author_id:          uuid("author_id").notNull().references(() => users.id),
  idempotency_key:    uuid("idempotency_key").notNull(),
  input_hash:         text("input_hash").notNull(),
  status:             text("status").notNull().default("awaiting_admin"),
  proposed_window:    jsonb("proposed_window"),
  proposed_headcount: integer("proposed_headcount"),
  note:               text("note"),
  base:               jsonb("base").notNull(),
  needs_new_price:    boolean("needs_new_price"),
  admin_id:           uuid("admin_id").references(() => users.id),
  admin_reason:       text("admin_reason"),
  decided_at:         timestamp("decided_at", { withTimezone: true }),
  quote_request_id:   uuid("quote_request_id").references(() => quoteRequests.id),
  created_at:         timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:         timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  intent_key: unique("plan_change_suggestions_intent_key").on(t.author_id, t.idempotency_key),
  one_open:   uniqueIndex("plan_change_suggestions_one_open").on(t.request_id).where(sql`${t.status} = 'awaiting_admin'`),
}));

/** AI advice attached to a change request, for the admin only. Nothing reads it to decide the request's status. */
export const planChangeAdvice = pgTable("plan_change_advice", {
  suggestion_id:       uuid("suggestion_id").primaryKey().references(() => planChangeSuggestions.id, { onDelete: "cascade" }),
  state:               text("state").notNull().default("pending"),
  error:               text("error"),
  claim:               uuid("claim"),
  claimed_at:          timestamp("claimed_at", { withTimezone: true }),
  /** Fetched public pages: [{ id, url, title, content }] */
  evidence:            jsonb("evidence"),
  evidence_fetched_at: timestamp("evidence_fetched_at", { withTimezone: true }),
  reason:              text("reason"),
  citations:           jsonb("citations").notNull().default([]),
  model_name:          text("model_name"),
  checked_at:          timestamp("checked_at", { withTimezone: true }),
  device_verdict:      text("device_verdict"),
  device_reason:       text("device_reason"),
  created_at:          timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:          timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const planMessages = pgTable("plan_messages", {
  id:            uuid("id").primaryKey().defaultRandom(),
  request_id:    uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  /** null for lines the system wrote */
  author_id:     uuid("author_id").references(() => users.id),
  author_role:   text("author_role").notNull(),
  kind:          text("kind").notNull(),
  body:          text("body").notNull(),
  suggestion_id: uuid("suggestion_id").references(() => planChangeSuggestions.id),
  redacted_at:   timestamp("redacted_at", { withTimezone: true }),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  request_idx: index("plan_messages_request_idx").on(t.request_id, t.created_at),
}));

export const quotes = pgTable("quotes", {
  id:                 uuid("id").primaryKey().defaultRandom(),
  request_id:         uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  admin_id:           uuid("admin_id").notNull().references(() => users.id),
  quote_request_id:   uuid("quote_request_id").references(() => quoteRequests.id),
  /** [{ label, qty, unit_cents }] */
  line_items:         jsonb("line_items").notNull().default([]),
  venue_total_cents:  integer("venue_total_cents").notNull(),
  platform_fee_cents: integer("platform_fee_cents").notNull(),
  total_cents:        integer("total_cents").notNull(),
  per_head_cents:     integer("per_head_cents").notNull(),
  chosen_window:      jsonb("chosen_window").notNull(),
  expires_at:         timestamp("expires_at", { withTimezone: true }).notNull(),
  status:             quoteStatusEnum("status").notNull().default("sent"),
  /** The refundable no-show deposit inside total_cents: per head, and times the number booked. */
  deposit_per_head_cents: integer("deposit_per_head_cents").notNull().default(0),
  deposit_cents:      integer("deposit_cents").notNull().default(0),
  created_at:         timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  /** Target of bookings' composite key, so a booking cannot cite another plan's quote. */
  id_request_unique: unique("quotes_id_request_unique").on(t.id, t.request_id),
  request_idx: index("quotes_request_idx").on(t.request_id),
  expiry_idx:  index("quotes_expiry_idx").on(t.status, t.expires_at),
}));

export const bookings = pgTable("bookings", {
  id:               uuid("id").primaryKey().defaultRandom(),
  request_id:       uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  quote_id:         uuid("quote_id").notNull().references(() => quotes.id),
  venue_id:         uuid("venue_id").references(() => venues.id),
  vendor:           varchar("vendor", { length: 200 }).notNull(),
  external_ref:     varchar("external_ref", { length: 200 }),
  confirmation_url: text("confirmation_url"),
  booked_by:        uuid("booked_by").notNull().references(() => users.id),
  booked_at:        timestamp("booked_at", { withTimezone: true }),
  status:           bookingStatusEnum("status").notNull().default("pending"),
  created_at:       timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  id_quote_unique: unique("bookings_id_quote_unique").on(t.id, t.quote_id),
  quote_request_fk: foreignKey({ name: "bookings_quote_request_fk", columns: [t.quote_id, t.request_id], foreignColumns: [quotes.id, quotes.request_id] }),
  request_idx: index("bookings_request_idx").on(t.request_id),
}));

/** Immutable once issued. A correction is a new receipt referencing the old. */
export const receipts = pgTable("receipts", {
  id:          uuid("id").primaryKey().defaultRandom(),
  quote_id:    uuid("quote_id").notNull().references(() => quotes.id),
  booking_id:  uuid("booking_id").notNull().references(() => bookings.id),
  receipt_no:  varchar("receipt_no", { length: 32 }).notNull(),
  supersedes:  uuid("supersedes"),
  html:        text("html").notNull(),
  pdf_url:     text("pdf_url"),
  /** the AI-written prose only. Never the numbers. */
  generated_copy: jsonb("generated_copy").notNull().default({}),
  issued_at:   timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  recipients:  jsonb("recipients").notNull().default([]),
}, (t) => ({
  booking_quote_fk: foreignKey({ name: "receipts_booking_quote_fk", columns: [t.booking_id, t.quote_id], foreignColumns: [bookings.id, bookings.quote_id] }),
  receipt_no_key: uniqueIndex("receipts_receipt_no_key").on(t.receipt_no),
  booking_idx:    index("receipts_booking_idx").on(t.booking_id),
}));

export const payments = pgTable("payments", {
  id:           uuid("id").primaryKey().defaultRandom(),
  user_id:      uuid("user_id").notNull().references(() => users.id),
  request_id:   uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  kind:         paymentKindEnum("kind").notNull(),
  rail:         paymentRailEnum("rail").notNull(),
  collection_mode: text("collection_mode").notNull().default("single"),
  amount_cents: integer("amount_cents").notNull(),
  stripe_ref:   varchar("stripe_ref", { length: 255 }),
  status:       paymentStatusEnum("status").notNull().default("pending"),
  captured_at:  timestamp("captured_at", { withTimezone: true }),
  refunded_at:  timestamp("refunded_at", { withTimezone: true }),
  /** What the payer's bank shows, and what an admin reconciles against. */
  reference:    varchar("reference", { length: 25 }),
  qr_payload:   text("qr_payload"),
  confirmed_by: uuid("confirmed_by").references(() => users.id),
  confirmed_at: timestamp("confirmed_at", { withTimezone: true }),
  payer_note:   text("payer_note"),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  stripe_ref_key: uniqueIndex("payments_stripe_ref_key").on(t.stripe_ref),
  request_idx:    index("payments_request_idx").on(t.request_id),
  /** Added in migration 0008 and undeclared here until 0009 — the drift meant
   *  a generated migration would have tried to create it a second time. */
  reference_key:  uniqueIndex("payments_reference_key").on(t.reference)
                    .where(sql`reference IS NOT NULL`),
}));

/**
 * Money WIBEZ owes back, one row per payment it came from. WIBEZ never sends it:
 * an admin makes the transfer by hand and records it. Migration 0045 keeps the
 * rows on a payment from ever exceeding it.
 */
export const refunds = pgTable("refunds", {
  id:             uuid("id").primaryKey().defaultRandom(),
  request_id:     uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  payment_id:     uuid("payment_id").notNull().references(() => payments.id),
  amount_cents:   integer("amount_cents").notNull(),
  reason:         text("reason").notNull(),
  status:         text("status").notNull().default("pending"),
  approved_by:    uuid("approved_by").references(() => users.id),
  sent_at:        timestamp("sent_at", { withTimezone: true }),
  bank_reference: varchar("bank_reference", { length: 100 }),
  note:           text("note"),
  /** The cancelled refund this one puts back; each can be restored once. */
  replaces_id:    uuid("replaces_id"),
  created_at:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  replaces_unique: unique("refunds_replaces_key").on(t.replaces_id),
  request_idx:     index("refunds_request_idx").on(t.request_id),
  payment_idx:     index("refunds_payment_idx").on(t.payment_id),
  status_idx:      index("refunds_status_idx").on(t.status, t.created_at),
}));

/** What cancelling a booked plan cost, as recorded at the time. */
export const cancellationCharges = pgTable("cancellation_charges", {
  request_id:      uuid("request_id").primaryKey().references(() => activityRequests.id, { onDelete: "cascade" }),
  captured_cents:  integer("captured_cents").notNull(),
  venue_fee_cents: integer("venue_fee_cents").notNull(),
  wibez_fee_cents: integer("wibez_fee_cents").notNull(),
  refund_cents:    integer("refund_cents").notNull(),
  entered_by:      uuid("entered_by").notNull().references(() => users.id),
  reason:          text("reason"),
  created_at:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const depositSettlements = pgTable("deposit_settlements", {
  request_id:    uuid("request_id").primaryKey().references(() => activityRequests.id, { onDelete: "cascade" }),
  no_show_count: integer("no_show_count").notNull(),
  charged_cents: integer("charged_cents").notNull(),
  refund_cents:  integer("refund_cents").notNull(),
  settled_by:    uuid("settled_by").notNull().references(() => users.id),
  settled_at:    timestamp("settled_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A change the admin proposes to a paid plan; the organiser accepts an option or cancels. */
export const planChangeProposals = pgTable("plan_change_proposals", {
  id:           uuid("id").primaryKey().defaultRandom(),
  request_id:   uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  kind:         text("kind").notNull(),
  proposed_by:  uuid("proposed_by").notNull().references(() => users.id),
  message:      text("message").notNull(),
  /** [{ label, chosen_window?: { start, end }, extra_cents }] */
  options:      jsonb("options").notNull(),
  status:       text("status").notNull().default("open"),
  chosen_index: integer("chosen_index"),
  responded_by: uuid("responded_by").references(() => users.id),
  responded_at: timestamp("responded_at", { withTimezone: true }),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  one_open:    uniqueIndex("plan_change_proposals_one_open").on(t.request_id).where(sql`${t.status} = 'open'`),
  request_idx: index("plan_change_proposals_request_idx").on(t.request_id, t.created_at),
}));

/**
 * The organiser's contact details for one booking (migration 0046). Personal
 * data: held only while `status = 'provided'` and deleted after the event.
 */
export const bookingContacts = pgTable("booking_contacts", {
  id:            uuid("id").primaryKey().defaultRandom(),
  request_id:    uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  booking_id:    uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  /** The organiser who was asked. */
  user_id:       uuid("user_id").notNull().references(() => users.id),
  venue_name:    text("venue_name").notNull(),
  fields:        text("fields").array().notNull(),
  reason:        text("reason"),
  status:        text("status").notNull().default("requested"),
  requested_by:  uuid("requested_by").notNull().references(() => users.id),
  requested_at:  timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  contact_name:  text("contact_name"),
  contact_phone: text("contact_phone"),
  contact_email: text("contact_email"),
  consent_text:  text("consent_text"),
  consented_at:  timestamp("consented_at", { withTimezone: true }),
  declined_at:   timestamp("declined_at", { withTimezone: true }),
  deleted_at:    timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({
  one_live:    uniqueIndex("booking_contacts_one_live").on(t.request_id).where(sql`${t.status} IN ('requested','provided')`),
  request_idx: index("booking_contacts_request_idx").on(t.request_id, t.requested_at),
  user_idx:    index("booking_contacts_user_idx").on(t.user_id),
}));

/** Payment instructions and provider checkout state are separate from the ledger. */
export const peerPaymentIntents = pgTable("peer_payment_intents", {
  id: uuid("id").primaryKey(), group_id: uuid("group_id").notNull().references(()=>groups.id,{onDelete:"cascade"}),
  from_user_id: uuid("from_user_id").notNull().references(()=>users.id), to_user_id: uuid("to_user_id").notNull().references(()=>users.id),
  amount_cents: integer("amount_cents").notNull(), reference: varchar("reference",{length:25}).notNull().unique(),
  created_at: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(), expires_at: timestamp("expires_at",{withTimezone:true}).notNull().default(sql`now()+interval '24 hours'`),
},t=>({lookup:index("peer_payment_intents_lookup").on(t.group_id,t.from_user_id,t.to_user_id,t.amount_cents)}));
export const paymentCustomers = pgTable("payment_customers", {
  user_id: uuid("user_id").primaryKey().references(()=>users.id), stripe_customer_id: text("stripe_customer_id").notNull().unique(), created_at: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
});
export const merchantCheckouts = pgTable("merchant_checkouts", {
  id: uuid("id").primaryKey(), payment_id: uuid("payment_id").notNull().references(()=>payments.id,{onDelete:"cascade"}),
  user_id: uuid("user_id").notNull().references(()=>users.id), quote_id: uuid("quote_id").notNull().references(()=>quotes.id),
  idempotency_key: varchar("idempotency_key",{length:100}).notNull(), stripe_session_id: text("stripe_session_id").unique(), url:text("url"),
  status:text("status").notNull().default("creating"),amount_cents:integer("amount_cents").notNull(),created_at:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
},t=>({key:uniqueIndex("merchant_checkouts_user_id_idempotency_key_key").on(t.user_id,t.idempotency_key),active:uniqueIndex("merchant_checkout_active_payment").on(t.payment_id).where(sql`status IN ('creating','open')`)}));

// ─────────────────────────────────────────────────────────────────────────────
// THE SPLITTER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A group expense.
 *
 * Immutable in every field that affects money. A correction is a new row
 * referencing the one it replaces — the same rule receipts follow (CLAUDE.md
 * rule 8), enforced by `guard_expense_immutable()` in migration 0009.
 */
export const expenses = pgTable("expenses", {
  id:           uuid("id").primaryKey().defaultRandom(),
  group_id:     uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  /** Null when nothing was booked — "Sarah bought the drinks". */
  request_id:   uuid("request_id").references(() => activityRequests.id, { onDelete: "set null" }),
  collected_by: expenseCollectorEnum("collected_by").notNull().default("member"),
  /** The member the group owes. Null exactly when WIBEZ collected it, because
   *  then nobody in the group is out of pocket. Multi-payer is out of v1. */
  paid_by:      uuid("paid_by").references(() => users.id),
  created_by:   uuid("created_by").notNull().references(() => users.id),
  description:  varchar("description", { length: 140 }).notNull(),
  /** Integer cents, strictly positive. A refund is its own expense, reversed. */
  total_cents:  integer("total_cents").notNull(),
  split_mode:   expenseSplitModeEnum("split_mode").notNull(),
  /** The inputs the shares were derived from, so a disputed split can be
   *  recomputed rather than argued about. */
  split_input:  jsonb("split_input").notNull().default({}),
  /** Handed to the largest-remainder tie-break. Stored so a re-derivation is
   *  identical rather than merely close. */
  rounding_offset: integer("rounding_offset").notNull().default(0),
  spent_at:     timestamp("spent_at", { withTimezone: true }).notNull().defaultNow(),
  /** A correction points at the row it replaces — receipts.supersedes. */
  supersedes:   uuid("supersedes"),
  voided_at:    timestamp("voided_at", { withTimezone: true }),
  voided_by:    uuid("voided_by").references(() => users.id),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  one_revision: uniqueIndex("expenses_one_revision").on(t.supersedes).where(sql`${t.supersedes} is not null`),
  request_group_fk: foreignKey({ name: "expenses_request_group_fk", columns: [t.request_id, t.group_id], foreignColumns: [activityRequests.id, activityRequests.group_id] }),
  group_idx:   index("expenses_group_idx").on(t.group_id, t.spent_at),
  request_idx: index("expenses_request_idx").on(t.request_id),
  paid_by_idx: index("expenses_paid_by_idx").on(t.paid_by),
}));

/**
 * One row per person on an expense. These sum to `expenses.total_cents`
 * exactly, always — a deferred constraint trigger checks it at COMMIT, so no
 * expense can exist with an unallocated cent.
 */
export const expenseShares = pgTable("expense_shares", {
  expense_id:   uuid("expense_id").notNull().references(() => expenses.id, { onDelete: "cascade" }),
  user_id:      uuid("user_id").notNull().references(() => users.id),
  amount_cents: integer("amount_cents").notNull(),
  /** The cents, basis points or weight this member was given. */
  input_value:  integer("input_value"),
  /** Set only when WIBEZ collected this share directly. Null for every debt
   *  settled between members. */
  payment_id:   uuid("payment_id").references(() => payments.id),
}, (t) => ({
  pk:       primaryKey({ columns: [t.expense_id, t.user_id] }),
  user_idx: index("expense_shares_user_idx").on(t.user_id),
}));

/**
 * A transfer from one member to another.
 *
 * Deliberately not scoped to an expense: settlements settle *balances*. That
 * one decision means an expense can be corrected without orphaning a payment,
 * and nobody can over-settle a bill.
 */
export const settlements = pgTable("settlements", {
  id:              uuid("id").primaryKey().defaultRandom(),
  group_id:        uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  from_user_id:    uuid("from_user_id").notNull().references(() => users.id),
  to_user_id:      uuid("to_user_id").notNull().references(() => users.id),
  amount_cents:    integer("amount_cents").notNull(),
  intent_id: uuid("intent_id").unique().references(() => peerPaymentIntents.id),
  foreign_payment: jsonb("foreign_payment").$type<import("@wibez/core").SettlementForeignPayment | null>(),
  status:          settlementStatusEnum("status").notNull().default("claimed"),
  method:          varchar("method", { length: 20 }).notNull().default("paynow"),
  /** What the payer's bank shows. WIBEZ never sees this money. */
  reference:       varchar("reference", { length: 25 }),
  note:            text("note"),
  /** Two taps on "I sent it" must not become two settlements. */
  idempotency_key: varchar("idempotency_key", { length: 64 }),
  claimed_at:      timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
  confirmed_at:    timestamp("confirmed_at", { withTimezone: true }),
  disputed_at:     timestamp("disputed_at", { withTimezone: true }),
  created_at:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  group_idx: index("settlements_group_idx").on(t.group_id, t.created_at),
  pair_idx:  index("settlements_pair_idx").on(t.from_user_id, t.to_user_id),
}));

/**
 * Where to send somebody money.
 *
 * Deliberately not `users.phone`. That number is nullable, unverified outside
 * matchmaking, nulled on account deletion, and documented as never exposed to
 * other users. Inheriting it would send real money to a mistyped number and
 * quietly reverse a privacy rule. This one is entered on purpose, as a payout
 * instrument, and `shared_at` is the revocable consent to show it to the group.
 */
export const payoutProxies = pgTable("payout_proxies", {
  user_id:      uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  kind:         payoutProxyKindEnum("kind").notNull(),
  value:        varchar("value", { length: 32 }).notNull(),
  /** The name the payer's bank will show, so they can check before sending. */
  display_name: varchar("display_name", { length: 60 }),
  shared_at:    timestamp("shared_at", { withTimezone: true }),
  verified_at:  timestamp("verified_at", { withTimezone: true }),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:   timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stripe retries. Every processed event id lands here first, so a replay is a
 * no-op instead of a double capture.
 */
export const stripeEvents = pgTable("stripe_events", {
  id:           varchar("id", { length: 255 }).primaryKey(),
  type:         varchar("type", { length: 100 }).notNull(),
  processed_at: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─────────────────────────────────────────────────────────────────────────────
// FEED
// ─────────────────────────────────────────────────────────────────────────────

export const posts = pgTable("posts", {
  id:            uuid("id").primaryKey().defaultRandom(),
  author_id:     uuid("author_id").notNull().references(() => users.id),
  group_id:      uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
  kind:          postKindEnum("kind").notNull(),
  caption:       text("caption"),
  activity_type: varchar("activity_type", { length: 50 }),
  event_at:      timestamp("event_at", { withTimezone: true }),
  venue_id:      uuid("venue_id").references(() => venues.id),
  capacity:      integer("capacity"),
  visibility:    postVisibilityEnum("visibility").notNull().default("public"),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deleted_at:    timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({
  feed_idx:   index("posts_feed_idx").on(t.visibility, t.created_at),
  author_idx: index("posts_author_idx").on(t.author_id),
}));

export const postMedia = pgTable("post_media", {
  id:      uuid("id").primaryKey().defaultRandom(),
  post_id: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  url:     text("url").notNull(),
  width:   integer("width"),
  height:  integer("height"),
  ordinal: smallint("ordinal").notNull().default(0),
}, (t) => ({
  post_idx: index("post_media_post_idx").on(t.post_id, t.ordinal),
}));

export const postLikes = pgTable("post_likes", {
  post_id:    uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  user_id:    uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.post_id, t.user_id] }),
}));

export const postComments = pgTable("post_comments", {
  id:         uuid("id").primaryKey().defaultRandom(),
  post_id:    uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  user_id:    uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body:       text("body").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deleted_at: timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({
  post_idx: index("post_comments_post_idx").on(t.post_id, t.created_at),
}));

/** An open_event post that fills becomes a group. */
export const eventInterests = pgTable("event_interests", {
  post_id:    uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  user_id:    uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status:     eventInterestStatusEnum("status").notNull().default("interested"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.post_id, t.user_id] }),
}));

// ─────────────────────────────────────────────────────────────────────────────
// MATCHING — v0.2. Tables exist from day one so the schema never churns again.
// ─────────────────────────────────────────────────────────────────────────────

export const matchPool = pgTable("match_pool", {
  user_id:        uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  activity_types: text("activity_types").array().notNull().default([]),
  neighbourhood:  varchar("neighbourhood", { length: 100 }),
  availability:   jsonb("availability").notNull().default({}),
  status:         matchPoolStatusEnum("status").notNull().default("waiting"),
  joined_at:      timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
});

export const matchRuns = pgTable("match_runs", {
  id:            uuid("id").primaryKey().defaultRandom(),
  ran_at:        timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
  pool_size:     integer("pool_size").notNull(),
  groups_formed: integer("groups_formed").notNull(),
  unmatched:     integer("unmatched").notNull().default(0),
  /** Why a run produced nothing, so an empty run does not read as broken. */
  note:          text("note"),
});

export const matchResults = pgTable("match_results", {
  run_id:   uuid("run_id").notNull().references(() => matchRuns.id, { onDelete: "cascade" }),
  user_id:  uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  group_id: uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
  score:    numeric("score", { precision: 6, scale: 5 }).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.run_id, t.user_id] }),
}));

// ─────────────────────────────────────────────────────────────────────────────
// TRUST
// ─────────────────────────────────────────────────────────────────────────────

/** Survives user deletion — these rows feed other people's Wibez meters. */
export const attendance = pgTable("attendance", {
  id:          uuid("id").primaryKey().defaultRandom(),
  user_id:     uuid("user_id").notNull(),
  request_id:  uuid("request_id").notNull().references(() => activityRequests.id),
  outcome:     attendanceOutcomeEnum("outcome").notNull(),
  method:      attendanceMethodEnum("method").notNull().default("admin"),
  recorded_at: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  user_request_key: uniqueIndex("attendance_user_request_key").on(t.user_id, t.request_id),
  user_idx:         index("attendance_user_idx").on(t.user_id),
}));

export const wibezScores = pgTable("wibez_scores", {
  user_id:        uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  score:          integer("score").notNull().default(60),
  attended_count: integer("attended_count").notNull().default(0),
  no_show_count:  integer("no_show_count").notNull().default(0),
  conduct_flags:  integer("conduct_flags").notNull().default(0),
  current_streak: integer("current_streak").notNull().default(0),
  best_streak:    integer("best_streak").notNull().default(0),
  updated_at:     timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const reports = pgTable("reports", {
  id:               uuid("id").primaryKey().defaultRandom(),
  reporter_id:      uuid("reporter_id").notNull().references(() => users.id),
  reported_user_id: uuid("reported_user_id").notNull().references(() => users.id),
  group_id:         uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
  reason:           varchar("reason", { length: 50 }).notNull(),
  detail:           text("detail"),
  status:           reportStatusEnum("status").notNull().default("open"),
  created_at:       timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolved_at:      timestamp("resolved_at", { withTimezone: true }),
}, (t) => ({
  /** the 24h SLA queue, and the §4 `held` hard rule reads this */
  open_idx:     index("reports_open_idx").on(t.status, t.created_at),
  reported_idx: index("reports_reported_idx").on(t.reported_user_id),
}));

export const blocks = pgTable("blocks", {
  blocker_id: uuid("blocker_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  blocked_id: uuid("blocked_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.blocker_id, t.blocked_id] }),
}));

// ─────────────────────────────────────────────────────────────────────────────
// AI HOST — every action written here BEFORE dispatch (ARCHITECTURE §5 rule 4).
// Audit log and eval dataset in one.
// ─────────────────────────────────────────────────────────────────────────────

export const hostActions = pgTable("host_actions", {
  id:            uuid("id").primaryKey().defaultRandom(),
  group_id:      uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  request_id:    uuid("request_id").references(() => activityRequests.id, { onDelete: "set null" }),
  /** The run this action belongs to. Null for actions logged before 0017. */
  run_id:        uuid("run_id").references(() => hostRuns.id, { onDelete: "set null" }),
  tool:          varchar("tool", { length: 50 }).notNull(),
  input:         jsonb("input").notNull().default({}),
  output:        jsonb("output"),
  host_state:    varchar("host_state", { length: 30 }).notNull(),
  dispatched_at: timestamp("dispatched_at", { withTimezone: true }),
  error:         text("error"),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  group_idx: index("host_actions_group_idx").on(t.group_id, t.created_at),
  run_idx:   index("host_actions_run_idx").on(t.run_id),
}));

/**
 * One explicit `/plan` or AI-button request, from trigger to published result.
 *
 * `idempotency_key` is the trigger's stable identity, so a retried trigger finds
 * the run it already made. Workers claim runs with a lease; an expired lease is
 * reclaimed until `max_attempts`, then the run fails. `claim_host_run()` and
 * `finish_host_run()` in migration 0017 are the only intended writers of
 * `status`, and finishing re-checks membership and the plan version.
 */
export const hostRuns = pgTable("host_runs", {
  id:                 uuid("id").primaryKey().defaultRandom(),
  group_id:           uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  /** The plan being updated, or — for a create — the plan the run produced. */
  request_id:         uuid("request_id"),
  mode:               hostRunModeEnum("mode").notNull(),
  requested_by:       uuid("requested_by").notNull().references(() => users.id),
  trigger_message_id: uuid("trigger_message_id").references(() => devMessages.id, { onDelete: "set null" }),
  idempotency_key:    varchar("idempotency_key", { length: 64 }).notNull(),
  /** The plan version the run read. A different version at finish is stale. */
  input_version:      integer("input_version"),
  /** Context is read up to here and no further, so a retry reads the same chat. */
  context_cutoff:     timestamp("context_cutoff", { withTimezone: true }).notNull().defaultNow(),
  status:             hostRunStatusEnum("status").notNull().default("queued"),
  attempts:           integer("attempts").notNull().default(0),
  max_attempts:       integer("max_attempts").notNull().default(3),
  lease_owner:        varchar("lease_owner", { length: 100 }),
  lease_expires_at:   timestamp("lease_expires_at", { withTimezone: true }),
  model:              varchar("model", { length: 100 }),
  /** The validated draft or clarification. Never raw model output. */
  result:             jsonb("result"),
  error_code:         varchar("error_code", { length: 50 }),
  error_message:      text("error_message"),
  input_tokens:       integer("input_tokens"),
  output_tokens:      integer("output_tokens"),
  /** Provider cost in millionths of a US dollar — integer, like every amount. */
  cost_microusd:      bigint("cost_microusd", { mode: "number" }),
  created_at:         timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  started_at:         timestamp("started_at", { withTimezone: true }),
  finished_at:        timestamp("finished_at", { withTimezone: true }),
  updated_at:         timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  idempotency_key: uniqueIndex("host_runs_idempotency_key").on(t.group_id, t.idempotency_key),
  id_group_unique: unique("host_runs_id_group_unique").on(t.id, t.group_id),
  request_group_fk: foreignKey({ name: "host_runs_request_group_fk", columns: [t.request_id, t.group_id], foreignColumns: [activityRequests.id, activityRequests.group_id] }).onDelete("cascade"),
  claim_idx:   index("host_runs_claim_idx").on(t.status, t.lease_expires_at, t.created_at),
  group_idx:   index("host_runs_group_idx").on(t.group_id, t.created_at),
  request_idx: index("host_runs_request_idx").on(t.request_id),
}));

/**
 * A factual claim behind a suggestion, and what supports it.
 *
 * Append-only: evidence records what was checked and when. A claim with no
 * source is `unknown`, never quietly `supported`, and live availability is
 * never `supported` at all — nothing in this build can verify a booking.
 */
export const planEvidence = pgTable("plan_evidence", {
  id:           uuid("id").primaryKey().defaultRandom(),
  group_id:     uuid("group_id").notNull(),
  run_id:       uuid("run_id").notNull(),
  request_id:   uuid("request_id"),
  plan_version: integer("plan_version"),
  /** venue · price · opening_hours · availability · location · other */
  claim_kind:   varchar("claim_kind", { length: 20 }).notNull(),
  claim:        text("claim").notNull(),
  /** supported · unknown · unsupported */
  support:      varchar("support", { length: 12 }).notNull(),
  source_url:   text("source_url"),
  source_title: varchar("source_title", { length: 300 }),
  excerpt:      varchar("excerpt", { length: 1000 }),
  retrieved_at: timestamp("retrieved_at", { withTimezone: true }),
  /** Integer cents, price claims only. */
  amount_cents: integer("amount_cents"),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  run_group_fk: foreignKey({ name: "plan_evidence_run_group_fk", columns: [t.run_id, t.group_id], foreignColumns: [hostRuns.id, hostRuns.group_id] }).onDelete("cascade"),
  request_group_fk: foreignKey({ name: "plan_evidence_request_group_fk", columns: [t.request_id, t.group_id], foreignColumns: [activityRequests.id, activityRequests.group_id] }).onDelete("cascade"),
  run_idx:     index("plan_evidence_run_idx").on(t.run_id),
  request_idx: index("plan_evidence_request_idx").on(t.request_id, t.plan_version),
}));

// ─────────────────────────────────────────────────────────────────────────────
// Authenticated PostgreSQL chat. Legacy dev_* names are retained to preserve data.
// Every API route checks active membership; migration0014 adds retry deduplication.
// ─────────────────────────────────────────────────────────────────────────────

export const devMessages = pgTable("dev_messages", {
  client_nonce: uuid("client_nonce"),
  id:         uuid("id").primaryKey().defaultRandom(),
  thread_id:  uuid("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
  author_id:  uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body:       text("body").notNull(),
  kind:       varchar("kind", { length: 20 }).notNull().default("text"),
  meta:       jsonb("meta").notNull().default({}),
  reply_to:   uuid("reply_to"),
  edited_at:  timestamp("edited_at", { withTimezone: true }),
  deleted_at: timestamp("deleted_at", { withTimezone: true }),
  pinned_at:  timestamp("pinned_at", { withTimezone: true }),
  pinned_by:  uuid("pinned_by").references(() => users.id),
  attachment_url: text("attachment_url"),
  mentions:   uuid("mentions").array().notNull().default([]),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  thread_idx: index("dev_messages_thread_idx").on(t.thread_id, t.created_at),
  nonce_key: uniqueIndex("dev_messages_client_nonce_key").on(t.thread_id, t.author_id, t.client_nonce).where(sql`${t.client_nonce} IS NOT NULL`),
  cursor_idx: index("dev_messages_cursor_idx").on(t.thread_id, t.created_at.desc(), t.id.desc()),
}));

/** Ephemeral by nature: a stale row is simply old, and read with a short window. */
export const devTyping = pgTable("dev_typing", {
  thread_id:  uuid("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
  user_id:    uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  started_at: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.thread_id, t.user_id] }),
}));

export const devMessageReactions = pgTable("dev_message_reactions", {
  message_id: uuid("message_id").notNull().references(() => devMessages.id, { onDelete: "cascade" }),
  user_id:    uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  emoji:      varchar("emoji", { length: 16 }).notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk:          primaryKey({ columns: [t.message_id, t.user_id] }),
  message_idx: index("dev_message_reactions_message_idx").on(t.message_id),
}));

/** Who has been chased about an unanswered request, and by whom. */
export const requestNudges = pgTable("request_nudges", {
  request_id: uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  user_id:    uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  nudged_by:  uuid("nudged_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  nudged_at:  timestamp("nudged_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.request_id, t.user_id] }),
}));

/** Per-member read position in a thread. Outlives the development chat store. */
export const threadReads = pgTable("thread_reads", {
  thread_id:    uuid("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
  user_id:      uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  last_read_at: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.thread_id, t.user_id] }),
}));

export const authTicketUses = pgTable("auth_ticket_uses", {
  ticket_hash: varchar("ticket_hash", { length: 64 }).primaryKey(),
  consumed_at: timestamp("consumed_at", { withTimezone: true }).notNull().defaultNow(),
});
export const loginAttempts = pgTable("login_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 320 }).notNull(),
  request_ip: varchar("request_ip", { length: 64 }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  email_idx: index("login_attempts_email_idx").on(t.email, t.created_at),
  ip_idx: index("login_attempts_ip_idx").on(t.request_ip, t.created_at),
}));

/**
 * Marketing-site waitlist (0028). The address is stored lower-cased and once;
 * consent_at records when the person ticked the consent box.
 */
export const waitlistSignups = pgTable("waitlist_signups", {
  id:         uuid("id").primaryKey().defaultRandom(),
  email:      varchar("email", { length: 320 }).notNull(),
  consent_at: timestamp("consent_at", { withTimezone: true }).notNull(),
  source:     varchar("source", { length: 40 }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  email_key: uniqueIndex("waitlist_signups_email_key").on(t.email),
}));

/**
 * Per-IP counter for the public waitlist form, counted the way login_attempts
 * is for sign-in. Kept apart from waitlist_signups so an IP is never stored
 * next to an address, and pruned past its window on every write.
 */
export const waitlistAttempts = pgTable("waitlist_attempts", {
  id:         uuid("id").primaryKey().defaultRandom(),
  request_ip: varchar("request_ip", { length: 64 }).notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  ip_idx: index("waitlist_attempts_ip_idx").on(t.request_ip, t.created_at),
}));

// Social discovery. Follows are directional; mutual follows are displayed as friends.
export const userFollows = pgTable("user_follows", {
  followerId: uuid("follower_id").notNull().references(() => users.id, {onDelete:"cascade"}),
  followedId: uuid("followed_id").notNull().references(() => users.id, {onDelete:"cascade"}),
  createdAt: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
}, t => ({pk:primaryKey({columns:[t.followerId,t.followedId]}),followedIdx:index("user_follows_followed_idx").on(t.followedId)}));
export const socialImages = pgTable("social_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id,{onDelete:"cascade"}),
  mime: text("mime").notNull(), base64:text("base64").notNull(),
  createdAt: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
});
export const userStories = pgTable("user_stories", {
  id:uuid("id").primaryKey().defaultRandom(),
  authorId:uuid("author_id").notNull().references(() => users.id,{onDelete:"cascade"}),
  imageUrl:text("image_url").notNull(),caption:text("caption").notNull().default(""),
  createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
  expiresAt:timestamp("expires_at",{withTimezone:true}).notNull().default(sql`now() + interval '24 hours'`),
  deletedAt:timestamp("deleted_at",{withTimezone:true}),
});
export const userConnections = pgTable("user_connections",{
  requesterId:uuid("requester_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
  recipientId:uuid("recipient_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
  status:text("status").notNull().default("pending"),
  createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
},t=>({pk:primaryKey({columns:[t.requesterId,t.recipientId]})}));

export * from "./assistant-schema";

export * from "./wallet-schema";

export * from "./notifications-schema";

export * from "./suggestions-schema";
export * from "./provider-usage-schema";

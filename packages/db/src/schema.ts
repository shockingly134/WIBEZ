import {
  pgTable, pgEnum, uuid, varchar, text, boolean, integer, smallint,
  numeric, jsonb, timestamp, date, doublePrecision,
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
export const paymentRailEnum = pgEnum("payment_rail", ["card_hold", "paynow"]);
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
  host_enabled:  boolean("host_enabled").notNull().default(true),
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
}, (t) => ({
  pk:           primaryKey({ columns: [t.group_id, t.user_id] }),
  user_idx:     index("group_members_user_idx").on(t.user_id),
  one_owner: uniqueIndex("group_members_one_owner").on(t.group_id).where(sql`${t.role} = 'owner' AND ${t.left_at} IS NULL`),
}));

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
  organiser_id:          uuid("organiser_id").references(() => users.id),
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
}, (t) => ({
  id_group_unique: unique("activity_requests_id_group_unique").on(t.id, t.group_id),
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
}, (t) => ({
  pk:          primaryKey({ columns: [t.request_id, t.user_id] }),
  request_idx: index("request_votes_request_idx").on(t.request_id),
}));

// ─────────────────────────────────────────────────────────────────────────────
// QUOTES · BOOKINGS · RECEIPTS · PAYMENTS — money is always integer cents
// ─────────────────────────────────────────────────────────────────────────────

export const quotes = pgTable("quotes", {
  id:                 uuid("id").primaryKey().defaultRandom(),
  request_id:         uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  admin_id:           uuid("admin_id").notNull().references(() => users.id),
  /** [{ label, qty, unit_cents }] */
  line_items:         jsonb("line_items").notNull().default([]),
  venue_total_cents:  integer("venue_total_cents").notNull(),
  platform_fee_cents: integer("platform_fee_cents").notNull(),
  total_cents:        integer("total_cents").notNull(),
  per_head_cents:     integer("per_head_cents").notNull(),
  chosen_window:      jsonb("chosen_window").notNull(),
  expires_at:         timestamp("expires_at", { withTimezone: true }).notNull(),
  status:             quoteStatusEnum("status").notNull().default("sent"),
  created_at:         timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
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
  receipt_no_key: uniqueIndex("receipts_receipt_no_key").on(t.receipt_no),
  booking_idx:    index("receipts_booking_idx").on(t.booking_id),
}));

export const payments = pgTable("payments", {
  id:           uuid("id").primaryKey().defaultRandom(),
  user_id:      uuid("user_id").notNull().references(() => users.id),
  request_id:   uuid("request_id").notNull().references(() => activityRequests.id, { onDelete: "cascade" }),
  kind:         paymentKindEnum("kind").notNull(),
  rail:         paymentRailEnum("rail").notNull(),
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
  tool:          varchar("tool", { length: 50 }).notNull(),
  input:         jsonb("input").notNull().default({}),
  output:        jsonb("output"),
  host_state:    varchar("host_state", { length: 30 }).notNull(),
  dispatched_at: timestamp("dispatched_at", { withTimezone: true }),
  error:         text("error"),
  created_at:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  group_idx: index("host_actions_group_idx").on(t.group_id, t.created_at),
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

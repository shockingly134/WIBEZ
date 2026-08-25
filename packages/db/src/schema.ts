import {
  pgTable, pgEnum, uuid, varchar, text, boolean,
  numeric, jsonb, timestamp,
} from "drizzle-orm/pg-core";

export const bookingRequestStatusEnum = pgEnum("booking_request_status", [
  "draft", "submitted", "quoted", "confirmed", "declined", "cancelled",
]);

export const groups = pgTable("groups", {
  id:           uuid("id").primaryKey().defaultRandom(),
  name:         varchar("name", { length: 100 }).notNull(),
  avatar_url:   text("avatar_url"),
  kind:         varchar("kind", { length: 20 }).notNull().default("invite"),
  created_by:   uuid("created_by").notNull(),
  neighbourhood: varchar("neighbourhood", { length: 100 }),
  created_at:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  archived_at:  timestamp("archived_at", { withTimezone: true }),
});

export const groupMembers = pgTable("group_members", {
  group_id:    uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  user_id:     uuid("user_id").notNull(),
  role:        varchar("role", { length: 20 }).notNull().default("member"),
  verified_18: boolean("verified_18").notNull().default(false),
  joined_at:   timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  left_at:     timestamp("left_at", { withTimezone: true }),
});

export const messages = pgTable("messages", {
  id:             uuid("id").primaryKey().defaultRandom(),
  group_id:       uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  firestore_path: text("firestore_path").notNull(),
  created_at:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bookingRequests = pgTable("booking_requests", {
  id:             uuid("id").primaryKey().defaultRandom(),
  group_id:       uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  created_by:     uuid("created_by").notNull(),
  payload:        jsonb("payload").notNull().default({}),
  priority_score: numeric("priority_score", { precision: 5, scale: 4 }).notNull().default("0"),
  status:         bookingRequestStatusEnum("status").notNull().default("draft"),
  submitted_at:   timestamp("submitted_at", { withTimezone: true }),
  quoted_at:      timestamp("quoted_at", { withTimezone: true }),
  confirmed_at:   timestamp("confirmed_at", { withTimezone: true }),
  declined_at:    timestamp("declined_at", { withTimezone: true }),
  cancelled_at:   timestamp("cancelled_at", { withTimezone: true }),
  created_at:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at:     timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

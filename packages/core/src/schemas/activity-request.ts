import { z } from "zod";
import { text } from "../text";

/**
 * The 13 queue states. Mirrors the `request_status` Postgres enum — the
 * transition rules themselves live in `request_transitions`, not here.
 */
export const RequestStatusSchema = z.enum([
  "draft", "voting", "queued", "under_review", "info_needed", "quoted",
  "accepted", "booked", "declined", "expired", "self_serve", "cancelled", "held",
]);

export const RequestSourceSchema = z.enum(["host", "manual"]);

/** The most time options one plan can offer. The preference rank runs 0 to MAX_PREFERRED_WINDOWS - 1. */
export const MAX_PREFERRED_WINDOWS = 5;

export const PreferredWindowSchema = z.object({
  start:      z.string().datetime({ offset: true }),
  end:        z.string().datetime({ offset: true }),
  preference: z.number().int().min(0).max(MAX_PREFERRED_WINDOWS - 1).default(1),
}).refine((w) => Date.parse(w.end) > Date.parse(w.start), {
  message: "A window has to end after it starts",
  path: ["end"],
});

export const ActivityRequestSchema = z.object({
  id:                    z.string().uuid(),
  group_id:              z.string().uuid(),
  created_by:            z.string().uuid(),
  source:                RequestSourceSchema,
  activity_type:         text(50),
  title:                 text(140),
  description:           z.string().nullable(),
  preferred_windows:     z.array(PreferredWindowSchema),
  headcount_requested:   z.number().int().positive(),
  headcount_confirmed:   z.number().int().nonnegative(),
  /** integer cents, always */
  budget_per_head_cents: z.number().int().nonnegative().nullable(),
  venue_preference:      z.string().max(200).nullable(),
  notes:                 z.string().nullable(),
  needs_booking:         z.boolean(),
  priority_score:        z.number().min(0).max(1),
  status:                RequestStatusSchema,
  admin_id:              z.string().uuid().nullable(),
  decline_reason:        z.string().nullable(),
  held_reason:           z.string().nullable(),
  created_at:            z.string().datetime({ offset: true }),
  queued_at:             z.string().datetime({ offset: true }).nullable(),
  first_touched_at:      z.string().datetime({ offset: true }).nullable(),
  resolved_at:           z.string().datetime({ offset: true }).nullable(),
  /** Set when the organiser confirmed the time (/decide). Without it a plan has no chosen time. */
  decided_at:            z.string().datetime({ offset: true }).nullable().optional(),
  updated_at:            z.string().datetime({ offset: true }),
  /** Finalises this plan; independent of group ownership. */
  organiser_id:          z.string().uuid(),
  /** Material version. Votes are about one version; the database bumps it. */
  version:               z.number().int().positive(),
  client_intent_id:      z.string().uuid().nullable(),
  selected_window_index: z.number().int().nonnegative().default(0),
});

/** What a client may send. Everything else is server-owned. */
export const CreateActivityRequestSchema = ActivityRequestSchema.pick({
  activity_type:         true,
  title:                 true,
  description:           true,
  preferred_windows:     true,
  headcount_requested:   true,
  budget_per_head_cents: true,
  venue_preference:      true,
  notes:                 true,
  needs_booking:         true,
}).partial({
  description:           true,
  budget_per_head_cents: true,
  venue_preference:      true,
  notes:                 true,
  needs_booking:         true,
}).extend({
  /**
   * Generated once per "create plan" intent and resent on retry. A retry with
   * the same id returns the plan it already made instead of a second one.
   */
  client_intent_id:      z.string().uuid().optional(),
  /** Capped on the way in only; a stored plan is never re-validated against it. */
  preferred_windows:     z.array(PreferredWindowSchema)
    .max(MAX_PREFERRED_WINDOWS, `Offer at most ${MAX_PREFERRED_WINDOWS} times`),
});

/**
 * What a client may change after the fact. Every field is optional, but an
 * empty body is rejected rather than treated as a successful no-op — a PATCH
 * that silently changes nothing reads as success to the caller.
 *
 * `needs_booking` is editable on purpose: a group realising it can organise
 * something itself is the whole point of the `self_serve` branch, and the only
 * honest way to say so is to change the request.
 *
 * `expected_version` is the version the client was looking at. When sent, an
 * edit made against a plan that has since changed is a 409, not an overwrite.
 */
export const UpdateActivityRequestSchema = CreateActivityRequestSchema
  .omit({ client_intent_id: true })
  .partial()
  .extend({ expected_version: z.number().int().positive().optional() })
  .refine((b) => Object.keys(b).some((k) => k !== "expected_version"), {
    message: "Nothing to update",
  });

export const VoteSchema = z.enum(["in", "out", "maybe"]);

export const RequestVoteSchema = z.object({
  request_id:   z.string().uuid(),
  user_id:      z.string().uuid(),
  vote:         VoteSchema,
  window_prefs: z.array(z.number().int().nonnegative()),
  voted_at:     z.string().datetime({ offset: true }),
  plan_version: z.number().int().positive(),
});

/**
 * One vote as a chat plan card shows it. `current_member` is false for someone
 * who has since left the group: their vote still exists, but a card counting
 * "who is still to answer" must count the group as it is now.
 */
export const PlanCardVoteSchema = z.object({
  user_id:        z.string().uuid(),
  display_name:   z.string(),
  avatar_url:     z.string().nullable(),
  vote:           VoteSchema,
  /** Ordered: the first index is the voter's first choice of time. */
  window_prefs:   z.array(z.number().int().nonnegative()),
  voted_at:       z.string().datetime({ offset: true }),
  current_member: z.boolean(),
});

/** What a plan owes and what has landed, in integer cents. A claim is not money received. */
export const PaymentSummarySchema = z.object({
  due_cents:     z.number().int().nonnegative(),
  captured_cents: z.number().int().nonnegative(),
  claimed_cents: z.number().int().nonnegative(),
});
export type PaymentSummary = z.infer<typeof PaymentSummarySchema>;

export const PlanCardSchema = ActivityRequestSchema.extend({
  /** True once captured payments cover the accepted quote. */
  paid: z.boolean().optional(),
  payment_summary: PaymentSummarySchema.optional(),
  /** The organiser's display name, so a card can say who is running it. */
  organiser_name: z.string().nullable(),
  votes: z.array(PlanCardVoteSchema),
});

/** `GET /groups/:groupId/plan-cards` — every plan in the group, oldest first. */
export const GroupPlanCardsSchema = z.object({
  member_count: z.number().int().nonnegative(),
  plans:        z.array(PlanCardSchema),
});

/**
 * One plan waiting for the caller's answer, as a row on the home screen needs
 * it and no more. Counts are of current members only.
 */
export const PlanNeedingVoteSchema = z.object({
  id:                    z.string().uuid(),
  title:                 z.string(),
  version:               z.number().int().positive(),
  group_id:              z.string().uuid(),
  group_name:            z.string(),
  organiser_name:        z.string().nullable(),
  /** integer cents, always */
  budget_per_head_cents: z.number().int().nonnegative().nullable(),
  preferred_windows:     z.array(PreferredWindowSchema),
  in_count:              z.number().int().nonnegative(),
  maybe_count:           z.number().int().nonnegative(),
  out_count:             z.number().int().nonnegative(),
  member_count:          z.number().int().nonnegative(),
});

/** `GET /me/plans-needing-vote` — oldest first, at most 10; `total` counts them all. */
export const PlansNeedingVoteSchema = z.object({
  total: z.number().int().nonnegative(),
  plans: z.array(PlanNeedingVoteSchema),
});

export type ActivityRequest       = z.infer<typeof ActivityRequestSchema>;
export type CreateActivityRequest = z.infer<typeof CreateActivityRequestSchema>;
export type UpdateActivityRequest = z.infer<typeof UpdateActivityRequestSchema>;
export type RequestStatus         = z.infer<typeof RequestStatusSchema>;
export type RequestSource         = z.infer<typeof RequestSourceSchema>;
export type PreferredWindow       = z.infer<typeof PreferredWindowSchema>;
export type RequestVote           = z.infer<typeof RequestVoteSchema>;
export type Vote                  = z.infer<typeof VoteSchema>;
export type PlanCardVote           = z.infer<typeof PlanCardVoteSchema>;
export type PlanCard               = z.infer<typeof PlanCardSchema>;
export type GroupPlanCards         = z.infer<typeof GroupPlanCardsSchema>;
export type PlanNeedingVote        = z.infer<typeof PlanNeedingVoteSchema>;
export type PlansNeedingVote       = z.infer<typeof PlansNeedingVoteSchema>;

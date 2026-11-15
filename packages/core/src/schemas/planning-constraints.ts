import { z } from "zod";

/**
 * A member's private planning limits for one group — table
 * member_planning_constraints (migration 0027). The bounds here mirror the
 * table's CHECK constraints; the database refuses the same things.
 *
 * Only the member themself reads or writes their row, through
 * `/groups/:id/planning-constraints/me`. Nothing else returns it.
 */

/** Same order and spelling as the solver's `SoftFactor`. */
export const PRIORITY_FACTORS = ["budget", "travel", "time", "workload"] as const;
export const PriorityFactorSchema = z.enum(PRIORITY_FACTORS);
export type PriorityFactor = z.infer<typeof PriorityFactorSchema>;

export const TRAVEL_COMFORT_MIN_MINUTES = 5;
export const TRAVEL_COMFORT_MAX_MINUTES = 180;
/** S$10,000 a head. Far above any real activity; stops nonsense, not plans. */
export const MAX_PLANNING_BUDGET_CENTS = 1_000_000;

/**
 * A station code or planning-area name ("EW12", "Tampines"), never an address:
 * at most 40 characters, no '#' unit number, no run of five or more digits
 * (a postal code is six). Matches the `home_station_coarse` CHECK.
 */
export const HOME_STATION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .'()/&-]{0,39}$/;
export const HomeStationSchema = z.string().trim()
  .regex(HOME_STATION_PATTERN, "Use a station code or area name, not an address")
  .refine((s) => !/[0-9]{5}/.test(s), "Use a station code or area name, not an address");

const Cents = z.number().int("Amounts are whole cents").min(0, "Amounts cannot be negative")
  .max(MAX_PLANNING_BUDGET_CENTS, "That budget is too large");

/** The comfort-above-limit issue carries this in `params.code`. */
export const BUDGET_COMFORT_ABOVE_LIMIT = "budget_comfort_above_limit";

/**
 * PUT body. A full replacement: an omitted field takes its default, as a new
 * row would. Unknown keys (a `user_id`, say) are rejected rather than ignored.
 */
export const PlanningConstraintsInputSchema = z.object({
  halal_required:       z.boolean().default(false),
  budget_limit_cents:   Cents.nullable().default(null),
  budget_comfort_cents: Cents.nullable().default(null),
  has_car:              z.boolean().default(false),
  home_station:         HomeStationSchema.nullable().default(null),
  travel_comfort_min:   z.number().int().min(TRAVEL_COMFORT_MIN_MINUTES).max(TRAVEL_COMFORT_MAX_MINUTES).default(30),
  weekday_late_ok:      z.boolean().default(true),
  priority_factor:      PriorityFactorSchema.nullable().default(null),
}).strict().superRefine((v, ctx) => {
  if (v.budget_limit_cents !== null && v.budget_comfort_cents !== null
      && v.budget_comfort_cents > v.budget_limit_cents) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ["budget_comfort_cents"],
      message: "Your comfortable budget cannot be above your limit",
      params: { code: BUDGET_COMFORT_ABOVE_LIMIT },
    });
  }
});

export type PlanningConstraintsInput = z.input<typeof PlanningConstraintsInputSchema>;
export type PlanningConstraintsValues = z.output<typeof PlanningConstraintsInputSchema>;

/** What a member who has said nothing is planned with — the column defaults. */
export const DEFAULT_PLANNING_CONSTRAINT_VALUES: Readonly<PlanningConstraintsValues> = Object.freeze(
  PlanningConstraintsInputSchema.parse({}),
);

/** GET/PUT response: the caller's own row, or the defaults with `exists: false`. */
export const MemberPlanningConstraintsSchema = z.object({
  group_id:             z.string().uuid(),
  exists:               z.boolean(),
  halal_required:       z.boolean(),
  budget_limit_cents:   z.number().int().nullable(),
  budget_comfort_cents: z.number().int().nullable(),
  has_car:              z.boolean(),
  home_station:         z.string().nullable(),
  travel_comfort_min:   z.number().int(),
  weekday_late_ok:      z.boolean(),
  priority_factor:      PriorityFactorSchema.nullable(),
  created_at:           z.string().datetime({ offset: true }).nullable(),
  updated_at:           z.string().datetime({ offset: true }).nullable(),
});

export type MemberPlanningConstraints = z.infer<typeof MemberPlanningConstraintsSchema>;

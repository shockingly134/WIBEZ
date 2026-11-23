import { z } from "zod";
import {
  BUDGET_COMFORT_ABOVE_LIMIT, HomeStationSchema, MAX_PLANNING_BUDGET_CENTS, PriorityFactorSchema,
  type PlanningConstraintsValues,
} from "./planning-constraints";

/**
 * A member's account-wide planning profile, asked once in the first-run
 * questions (user_planning_profiles). It is the default for every group: a
 * group's own limits row, when the member sets one, wins over it.
 *
 * Sealed like the group limits: only the member reads or writes it through
 * `/me/planning-profile`, and the ranking engine reads it server-side. Their
 * address, food notes beyond halal, and anything typed in their own words
 * never come here: those stay on the device.
 */

/** Singapore's five districts (CDC), as asked on the map. */
export const HOME_REGIONS = ["south_west", "north_west", "central", "north_east", "south_east"] as const;
export const HomeRegionSchema = z.enum(HOME_REGIONS);
export type HomeRegion = z.infer<typeof HomeRegionSchema>;
export const HOME_REGION_LABELS: Record<HomeRegion, string> = {
  south_west: "South West", north_west: "North West", central: "Central", north_east: "North East", south_east: "South East",
};

export const TRAVEL_MODES = ["transit", "drive", "ride_hail", "walk_cycle"] as const;
export const TravelModeSchema = z.enum(TRAVEL_MODES);
export type TravelMode = z.infer<typeof TravelModeSchema>;

/** Nobody is asked for a travel time any more; this is what the engine plans with until a group says otherwise. */
export const PROFILE_TRAVEL_COMFORT_MIN = 45;

const Cents = z.number().int("Amounts are whole cents").min(0, "Amounts cannot be negative")
  .max(MAX_PLANNING_BUDGET_CENTS, "That budget is too large");

const unique = <T>(xs: readonly T[]) => new Set(xs).size === xs.length;

export const PlanningProfileInputSchema = z.object({
  region:               HomeRegionSchema,
  home_station:         HomeStationSchema.nullable().default(null),
  travel_modes:         z.array(TravelModeSchema).max(TRAVEL_MODES.length).refine(unique, "Each way to travel once").default([]),
  budget_comfort_cents: Cents.nullable().default(null),
  budget_limit_cents:   Cents.nullable().default(null),
  halal_required:       z.boolean().default(false),
  priorities:           z.array(PriorityFactorSchema).max(4).refine(unique, "Each priority once").default([]),
  weekday_late_ok:      z.boolean().default(true),
}).strict().superRefine((v, ctx) => {
  if (v.budget_limit_cents !== null && v.budget_comfort_cents !== null && v.budget_comfort_cents > v.budget_limit_cents) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ["budget_comfort_cents"],
      message: "Your comfortable budget cannot be above your limit", params: { code: BUDGET_COMFORT_ABOVE_LIMIT },
    });
  }
});
export type PlanningProfileInput = z.input<typeof PlanningProfileInputSchema>;
export type PlanningProfileValues = z.output<typeof PlanningProfileInputSchema>;

/** GET/PUT /me/planning-profile. `null` from GET means the member has not answered yet. */
export const PlanningProfileSchema = z.object({
  region:               HomeRegionSchema,
  home_station:         z.string().nullable(),
  travel_modes:         z.array(TravelModeSchema),
  budget_comfort_cents: z.number().int().nullable(),
  budget_limit_cents:   z.number().int().nullable(),
  halal_required:       z.boolean(),
  priorities:           z.array(PriorityFactorSchema),
  weekday_late_ok:      z.boolean(),
  created_at:           z.string(),
  updated_at:           z.string(),
});
export type PlanningProfile = z.infer<typeof PlanningProfileSchema>;

/** The group-limits shape a profile stands in for, when a member has set no limits in that group. */
export function profileToConstraintValues(p: Pick<PlanningProfileValues,
  "home_station" | "travel_modes" | "budget_comfort_cents" | "budget_limit_cents" | "halal_required" | "priorities" | "weekday_late_ok">,
): PlanningConstraintsValues {
  return {
    halal_required: p.halal_required,
    budget_limit_cents: p.budget_limit_cents,
    budget_comfort_cents: p.budget_comfort_cents,
    has_car: p.travel_modes.includes("drive"),
    home_station: p.home_station,
    travel_comfort_min: PROFILE_TRAVEL_COMFORT_MIN,
    weekday_late_ok: p.weekday_late_ok,
    priority_factor: p.priorities[0] ?? null,
  };
}

/** Only buses, trains or Grab get you home: the last-train rule applies. Walking or driving means it does not. */
export function reliesOnTransit(modes: readonly TravelMode[]): boolean {
  if (modes.length === 0) return true;
  return !modes.includes("drive") && !modes.includes("walk_cycle");
}

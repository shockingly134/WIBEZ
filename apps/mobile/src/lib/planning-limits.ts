import {
  MAX_PLANNING_BUDGET_CENTS,
  PlanningConstraintsInputSchema,
  parseDecimalCents,
  type MemberPlanningConstraints,
  type PlanningConstraintsValues,
  type PriorityFactor,
} from "@wibez/core";

/**
 * The private-limits form. Everything that is not a pixel lives here so it can
 * be tested: form state <-> API payload, validation, money, server errors.
 *
 * Money is integer cents (CLAUDE.md rule 2). A blank money field means "no
 * limit", which the API stores as null; it is never 0.
 */

/** Same flag the API checks. The server refuses regardless; this hides the entry point. */
export function planningLimitsEnabled(
  flag: string | undefined = process.env.EXPO_PUBLIC_PLANNING_LIMITS_ENABLED,
): boolean {
  return flag === "true";
}

export const TRAVEL_PRESETS = [15, 20, 30, 45, 60] as const;

export const PRIORITY_CHOICES: readonly { value: PriorityFactor | null; label: string }[] = [
  { value: "budget", label: "Budget" },
  { value: "travel", label: "Travel time" },
  { value: "time", label: "Timing" },
  { value: "workload", label: "Workload" },
  { value: null, label: "No preference" },
];

export type LimitsForm = {
  halal: boolean;
  /** Typed money, "" for none. */
  ceiling: string;
  comfort: string;
  travelMin: number;
  lateOk: boolean;
  hasCar: boolean;
  station: string;
  priority: PriorityFactor | null;
};

export type LimitsField = "ceiling" | "comfort" | "travelMin" | "station" | "priority" | "form";
export type LimitsErrors = Partial<Record<LimitsField, string>>;

export const DEFAULT_LIMITS_FORM: Readonly<LimitsForm> = Object.freeze({
  halal: false,
  ceiling: "",
  comfort: "",
  travelMin: 30,
  lateOk: true,
  hasCar: false,
  station: "",
  priority: null,
});

const MONEY_HINT = "Enter an amount like 15 or 12.50.";

/** Whole dollars or exactly two decimals: 1250 -> "12.50", 1500 -> "15". Integer maths only. */
export function centsToInput(cents: number | null): string {
  if (cents === null) return "";
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0")}`;
}

/** "" -> null (no limit); a valid amount -> cents; anything else -> undefined. */
export function moneyToCents(input: string): number | null | undefined {
  if (input.trim() === "") return null;
  return parseDecimalCents(input) ?? undefined;
}

export function formFromServer(row: MemberPlanningConstraints): LimitsForm {
  return {
    halal: row.halal_required,
    ceiling: centsToInput(row.budget_limit_cents),
    comfort: centsToInput(row.budget_comfort_cents),
    travelMin: row.travel_comfort_min,
    lateOk: row.weekday_late_ok,
    hasCar: row.has_car,
    station: row.home_station ?? "",
    priority: row.priority_factor,
  };
}

export type LimitsResult =
  | { ok: true; payload: PlanningConstraintsValues }
  | { ok: false; errors: LimitsErrors };

/**
 * Form -> the PUT body, or per-field messages. Checks the obvious things first
 * for friendly wording, then runs the API's own schema so the two cannot drift.
 */
export function toPayload(form: LimitsForm): LimitsResult {
  const errors: LimitsErrors = {};
  const ceiling = moneyToCents(form.ceiling);
  const comfort = moneyToCents(form.comfort);
  if (ceiling === undefined) errors.ceiling = MONEY_HINT;
  if (comfort === undefined) errors.comfort = MONEY_HINT;
  const cap = MAX_PLANNING_BUDGET_CENTS;
  if (typeof ceiling === "number" && ceiling > cap) errors.ceiling = `Keep it at S$${cap / 100} or under.`;
  if (typeof comfort === "number" && comfort > cap) errors.comfort = `Keep it at S$${cap / 100} or under.`;
  if (typeof ceiling === "number" && typeof comfort === "number" && comfort > ceiling && !errors.comfort) {
    errors.comfort = "Your comfortable budget can't be above your ceiling.";
  }
  const station = form.station.trim();

  const parsed = PlanningConstraintsInputSchema.safeParse({
    halal_required: form.halal,
    budget_limit_cents: ceiling === undefined ? null : ceiling,
    budget_comfort_cents: comfort === undefined ? null : comfort,
    has_car: form.hasCar,
    home_station: station === "" ? null : station,
    travel_comfort_min: form.travelMin,
    weekday_late_ok: form.lateOk,
    priority_factor: form.priority,
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      const field: LimitsField =
        key === "home_station" ? "station"
        : key === "budget_limit_cents" ? "ceiling"
        : key === "budget_comfort_cents" ? "comfort"
        : key === "travel_comfort_min" ? "travelMin"
        : key === "priority_factor" ? "priority"
        : "form";
      errors[field] ??= issue.message;
    }
  }
  if (Object.keys(errors).length > 0 || !parsed.success) return { ok: false, errors };
  return { ok: true, payload: parsed.data };
}

/** True when something is changed and not yet saved. Whitespace and "12.5" vs "12.50" do not count. */
export function isDirty(form: LimitsForm, saved: LimitsForm): boolean {
  const money = (s: string) => { const c = moneyToCents(s); return c === undefined ? `raw:${s.trim()}` : String(c); };
  return form.halal !== saved.halal
    || money(form.ceiling) !== money(saved.ceiling)
    || money(form.comfort) !== money(saved.comfort)
    || form.travelMin !== saved.travelMin
    || form.lateOk !== saved.lateOk
    || form.hasCar !== saved.hasCar
    || form.station.trim() !== saved.station.trim()
    || form.priority !== saved.priority;
}

/** The five presets, plus the stored value if an older save used another one. */
export function travelOptions(current: number): number[] {
  const all = new Set<number>([...TRAVEL_PRESETS, current]);
  return [...all].sort((a, b) => a - b);
}

export type LimitsApiProblem =
  | { kind: "disabled"; message: string }
  | { kind: "comfort"; message: string }
  | { kind: "message"; message: string };

/** Plain-language mapping for what the three routes can refuse with. */
export function describeLimitsError(e: unknown): LimitsApiProblem {
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
  const raw = e instanceof Error ? e.message : "";
  switch (code) {
    case "planning_limits_closed":
      return { kind: "disabled", message: "Private limits aren't available yet." };
    case "budget_comfort_above_limit":
      return { kind: "comfort", message: "Your comfortable budget can't be above your ceiling." };
    case "not_a_member":
      return { kind: "message", message: "You're not a member of this group any more." };
    case "group_archived":
      return { kind: "message", message: "This group is archived. You can't save changes, but you can still remove your limits." };
    case "group_not_found":
      return { kind: "message", message: "We couldn't find this group." };
    default:
      return { kind: "message", message: raw || "Something went wrong. Try again." };
  }
}

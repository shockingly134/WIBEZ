import type {
  CandidateOption,
  MemberInput,
  PlanningConstraints,
  PlanRoundInput,
} from "../types";

export function constraints(overrides: Partial<PlanningConstraints> = {}): PlanningConstraints {
  return {
    halalRequired: false,
    budgetLimitCents: null,
    budgetComfortCents: null,
    travelComfortMin: 30,
    weekdayLateOk: true,
    priorityFactor: null,
    ...overrides,
  };
}

export function member(
  id: string,
  c: Partial<PlanningConstraints> = {},
  extra: Partial<Omit<MemberInput, "id" | "constraints">> = {},
): MemberInput {
  return { id, constraints: constraints(c), debt: 0, consecutiveExclusions: 0, ...extra };
}

export function option(id: string, overrides: Partial<CandidateOption> = {}): CandidateOption {
  return { id, pricePerHeadCents: 2000, halalOk: true, endsLateOnWeekday: false, ...overrides };
}

/** Same travel minutes for every (option, member) pair. */
export function flatTravel(
  options: readonly CandidateOption[],
  members: readonly MemberInput[],
  minutes = 0,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const o of options) {
    out[o.id] = {};
    for (const m of members) out[o.id]![m.id] = minutes;
  }
  return out;
}

/**
 * The brainstorm's five-friend case, adapted.
 *
 * Prices in cents: O1 karaoke + dinner 4200 (not halal), O2 halal café + board
 * games 2600, O3 bowling + halal food court 3500. Debts A 0.6, E 0.3.
 * D has an assignment due (workload 0.8 / 0.6 / 0.7).
 *
 * Travel minutes are chosen here (the brainstorm gave only E's 45 min to O2):
 *
 *        A   B   C   D   E
 *   O1  25  20  25  25  40
 *   O2  25  25  20  30  45
 *   O3  30  25  30  25  30
 *
 * Votes replace the brainstorm's classified chat signals with explicit
 * per-plan votes: suggester / "I'm in" → in; asks details, emoji, hedge and
 * lukewarm → maybe; silence → no entry.
 */
export function fiveFriends(): PlanRoundInput {
  const members: MemberInput[] = [
    member("A", { halalRequired: true, budgetComfortCents: 4000, budgetLimitCents: 6000, travelComfortMin: 35 }, { debt: 0.6 }),
    member("B", { budgetComfortCents: 6000, budgetLimitCents: 10000, travelComfortMin: 30 }),
    member("C", { budgetComfortCents: 2500, budgetLimitCents: 3200, travelComfortMin: 35 }),
    member("D", { budgetComfortCents: 3500, budgetLimitCents: 5000, travelComfortMin: 30 }),
    member("E", { budgetComfortCents: 4000, budgetLimitCents: 6000, travelComfortMin: 40 }, { debt: 0.3 }),
  ];
  const options: CandidateOption[] = [
    option("O1", { pricePerHeadCents: 4200, halalOk: false }),
    option("O2", { pricePerHeadCents: 2600, halalOk: true }),
    option("O3", { pricePerHeadCents: 3500, halalOk: true }),
  ];
  return {
    members,
    options,
    votes: {
      O1: { B: "in", C: "maybe", D: "in", E: "maybe" },
      O2: { A: "maybe", B: "maybe", C: "in", E: "maybe" },
      O3: { A: "in", B: "maybe", C: "maybe", E: "in" },
    },
    travelMin: {
      O1: { A: 25, B: 20, C: 25, D: 25, E: 40 },
      O2: { A: 25, B: 25, C: 20, D: 30, E: 45 },
      O3: { A: 30, B: 25, C: 30, D: 25, E: 30 },
    },
    workload: {
      O1: { D: 0.8 },
      O2: { D: 0.6 },
      O3: { D: 0.7 },
    },
  };
}

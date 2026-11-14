/**
 * INTERIM: replace with the @wibez/core planning module once merged.
 *
 * A simplified, pure implementation of the planning round used by the marketing
 * demo. It has no I/O and no randomness: the same input always gives the same
 * decision. The UI consumes only the value returned by `decidePlan`.
 */

export type MemberId = string;
export type OptionId = string;
export type Vote = "in" | "maybe" | "out";
export type SoftFactor = "budget" | "travel" | "time" | "workload";

export interface PlanningConstraints {
  halalRequired: boolean;
  budgetLimitCents: number | null;
  budgetComfortCents: number | null;
  travelComfortMin: number;
  weekdayLateOk: boolean;
  priorityFactor: SoftFactor | null;
}

export interface MemberInput {
  id: MemberId;
  constraints: PlanningConstraints;
  debt: number;
  consecutiveExclusions: number;
}

export interface CandidateOption {
  id: OptionId;
  pricePerHeadCents: number;
  halalOk: boolean;
  endsLateOnWeekday: boolean;
}

export interface PlanRoundInput {
  members: readonly MemberInput[];
  options: readonly CandidateOption[];
  votes: Readonly<Record<OptionId, Readonly<Record<MemberId, Vote>>>>;
  travelMin: Readonly<Record<OptionId, Readonly<Record<MemberId, number>>>>;
}

export type PlanMode = "include" | "majority" | "insufficient_options";

export interface PlanDecision {
  mode: PlanMode;
  chosen: OptionId | null;
  shortlist: OptionId[];
  compromiseCost: number | null;
}

const ATTEND_THRESHOLD = 0.35;
const FACTOR_FLOOR = 0.05;
const VOTE_WEIGHT: Record<Vote, number> = { in: 1, maybe: 0.5, out: 0 };

function budgetFactor(price: number, c: PlanningConstraints): number {
  const limit = c.budgetLimitCents;
  const comfort = c.budgetComfortCents;
  if (comfort === null || price <= comfort) return 1;
  if (limit === null || limit <= comfort) return 1;
  const ratio = (price - comfort) / (limit - comfort);
  return 1 - 0.7 * ratio * ratio;
}

function travelFactor(t: number, comfort: number): number {
  const raw = (1 + Math.exp(-comfort / 7)) / (1 + Math.exp((t - comfort) / 7));
  return Math.min(1, raw);
}

function timeFactor(option: CandidateOption, c: PlanningConstraints): number {
  return option.endsLateOnWeekday && !c.weekdayLateOk ? 0.6 : 1;
}

function cellScore(
  member: MemberInput,
  option: CandidateOption,
  travel: number,
): number {
  const c = member.constraints;
  if (c.halalRequired && !option.halalOk) return 0;
  if (c.budgetLimitCents !== null && option.pricePerHeadCents > c.budgetLimitCents) {
    return 0;
  }
  const factors = [
    budgetFactor(option.pricePerHeadCents, c),
    travelFactor(travel, c.travelComfortMin),
    timeFactor(option, c),
  ];
  return factors.reduce((acc, s) => acc * Math.pow(Math.max(s, FACTOR_FLOOR), 1 / 3), 1);
}

interface Scored {
  id: OptionId;
  attendees: number;
  everyone: boolean;
  w: number;
  attendeeIds: ReadonlySet<MemberId>;
}

export function decidePlan(input: PlanRoundInput): PlanDecision {
  const { members, options, votes, travelMin } = input;
  const totalWeight = members.reduce((sum, m) => sum + (1 + m.debt), 0);

  const scored: Scored[] = [...options]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((option) => {
      const attendeeIds = new Set<MemberId>();
      let fitNumerator = 0;
      for (const m of members) {
        const cell = cellScore(m, option, travelMin[option.id]?.[m.id] ?? 0);
        if (cell >= ATTEND_THRESHOLD) {
          attendeeIds.add(m.id);
          fitNumerator += (1 + m.debt) * cell;
        }
      }
      let funSum = 0;
      for (const id of attendeeIds) {
        funSum += VOTE_WEIGHT[votes[option.id]?.[id] ?? "maybe"];
      }
      const fun = (funSum + 0.5) / (attendeeIds.size + 1);
      const fit = totalWeight > 0 ? fitNumerator / totalWeight : 0;
      return {
        id: option.id,
        attendees: attendeeIds.size,
        everyone: attendeeIds.size === members.length && members.length > 0,
        w: Math.sqrt(fun * fit),
        attendeeIds,
      };
    });

  // `scored` is already in id order, so a strict ">" keeps the lowest id on ties.
  const best = (pool: readonly Scored[]): Scored | null =>
    pool.reduce<Scored | null>((top, s) => (top === null || s.w > top.w ? s : top), null);

  const oInc = best(scored.filter((s) => s.everyone));
  const oMaj = best(scored.filter((s) => s.attendees > members.length / 2));

  const shortlistFor = (chosen: OptionId | null): OptionId[] => {
    const rest = scored
      .filter((s) => s.id !== chosen && s.w > 0)
      .sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1))
      .map((s) => s.id);
    return (chosen === null ? rest : [chosen, ...rest]).slice(0, 3);
  };

  if (oMaj === null) {
    return { mode: "insufficient_options", chosen: null, shortlist: shortlistFor(null), compromiseCost: null };
  }
  if (oInc === null) {
    return { mode: "majority", chosen: oMaj.id, shortlist: shortlistFor(oMaj.id), compromiseCost: null };
  }

  const cc = oMaj.w > 0 ? Math.max(0, (oMaj.w - oInc.w) / oMaj.w) : 0;
  let includeIt: boolean;
  if (cc < 0.3) {
    includeIt = true;
  } else if (cc <= 0.5) {
    includeIt = members.some(
      (m) => !oMaj.attendeeIds.has(m.id) && (m.debt >= 0.5 || m.consecutiveExclusions >= 2),
    );
  } else {
    includeIt = false;
  }

  const chosen = includeIt ? oInc : oMaj;
  return {
    mode: includeIt ? "include" : "majority",
    chosen: chosen.id,
    shortlist: shortlistFor(chosen.id),
    compromiseCost: cc,
  };
}

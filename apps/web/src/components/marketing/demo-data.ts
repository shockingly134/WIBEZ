import type {
  CandidateOption,
  MemberId,
  MemberInput,
  OptionId,
  PlanRoundInput,
  Vote,
} from "@/lib/planning-demo";

/** Everything here is fictional. */
export interface DemoMember {
  id: MemberId;
  name: string;
}

export interface DemoOption extends CandidateOption {
  name: string;
  halalLabel: string;
}

export interface PrivateLimits {
  ceilingDollars: number;
  halal: boolean;
  travelMin: number;
}

export const DEMO_MEMBERS: readonly DemoMember[] = [
  { id: "aisyah", name: "Aisyah" },
  { id: "junwei", name: "Jun Wei" },
  { id: "priya", name: "Priya" },
  { id: "marcus", name: "Marcus" },
  { id: "huimin", name: "Hui Min" },
];

export const DEMO_OPTIONS: readonly DemoOption[] = [
  { id: "bowling", name: "Bowling and halal food court", halalLabel: "Halal food", pricePerHeadCents: 3500, halalOk: true, endsLateOnWeekday: false },
  { id: "cafe", name: "Halal cafe and board games", halalLabel: "Halal food", pricePerHeadCents: 2600, halalOk: true, endsLateOnWeekday: false },
  { id: "karaoke", name: "Karaoke and dinner", halalLabel: "Not halal", pricePerHeadCents: 4200, halalOk: false, endsLateOnWeekday: true },
];

export const DEFAULT_LIMITS: Readonly<Record<MemberId, PrivateLimits>> = {
  aisyah: { ceilingDollars: 60, halal: true, travelMin: 45 },
  junwei: { ceilingDollars: 70, halal: false, travelMin: 40 },
  priya: { ceilingDollars: 50, halal: false, travelMin: 40 },
  marcus: { ceilingDollars: 80, halal: false, travelMin: 50 },
  huimin: { ceilingDollars: 30, halal: false, travelMin: 40 },
};

export const DEFAULT_VOTES: Readonly<Record<OptionId, Readonly<Record<MemberId, Vote>>>> = {
  bowling: { aisyah: "in", junwei: "in", priya: "maybe", marcus: "in", huimin: "maybe" },
  cafe: { aisyah: "in", junwei: "maybe", priya: "in", marcus: "maybe", huimin: "in" },
  karaoke: { aisyah: "out", junwei: "in", priya: "in", marcus: "in", huimin: "maybe" },
};

/** Fixed minutes each person needs to reach each option. */
export const DEMO_TRAVEL: Readonly<Record<OptionId, Readonly<Record<MemberId, number>>>> = {
  bowling: { aisyah: 25, junwei: 20, priya: 30, marcus: 35, huimin: 25 },
  cafe: { aisyah: 15, junwei: 25, priya: 20, marcus: 30, huimin: 20 },
  karaoke: { aisyah: 30, junwei: 15, priya: 25, marcus: 35, huimin: 40 },
};

export function buildRound(
  limits: Readonly<Record<MemberId, PrivateLimits>>,
  votes: Readonly<Record<OptionId, Readonly<Record<MemberId, Vote>>>>,
): PlanRoundInput {
  const members: MemberInput[] = DEMO_MEMBERS.map((m) => {
    const l = limits[m.id] ?? DEFAULT_LIMITS[m.id];
    return {
      id: m.id,
      debt: 0,
      consecutiveExclusions: 0,
      constraints: {
        halalRequired: l.halal,
        budgetLimitCents: l.ceilingDollars * 100,
        budgetComfortCents: Math.round(l.ceilingDollars * 0.75) * 100,
        travelComfortMin: l.travelMin,
        weekdayLateOk: true,
        priorityFactor: null,
      },
    };
  });
  return { members, options: DEMO_OPTIONS, votes, travelMin: DEMO_TRAVEL };
}

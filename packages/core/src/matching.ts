/**
 * Matchmaking — forming a group of strangers who might actually get on.
 *
 * Pure and tested, for the same reason `priority.ts` is: this decides who ends
 * up in a room together, so it has to be inspectable and tunable without a
 * migration. No DB access, no clock access.
 *
 * The safety rules that gate all of this live in the API, not here. This file
 * answers "who fits with whom", never "is this allowed to happen".
 */

/** The traits the quiz resolves to. Kept small on purpose. */
export const TRAITS = ["outgoing", "planner", "active", "adventurous"] as const;
export type Trait = (typeof TRAITS)[number];
export type Traits = Record<Trait, number>;

export const QUIZ_VERSION = 1;

export type QuizQuestion = {
  id: string;
  prompt: string;
  /** Left answer scores 0, right answer scores 1, on this trait. */
  trait: Trait;
  low: string;
  high: string;
};

/**
 * Six questions. A long quiz is a drop-off funnel, and the marginal question
 * buys less than the person who quits before finishing it.
 */
export const QUIZ: readonly QuizQuestion[] = [
  { id: "q1", trait: "outgoing",
    prompt: "A group of eight, half of them new to you",
    low: "I'd rather it was four people I know", high: "Sounds great" },
  { id: "q2", trait: "outgoing",
    prompt: "Saturday night",
    low: "Somewhere quiet", high: "Somewhere loud" },
  { id: "q3", trait: "planner",
    prompt: "Someone says \"let's do something this weekend\"",
    low: "Tell me the time and place", high: "I'll sort it and tell you" },
  { id: "q4", trait: "active",
    prompt: "Two hours free on a Sunday",
    low: "Food and a sit down", high: "Court, gym, somewhere to move" },
  { id: "q5", trait: "adventurous",
    prompt: "The group picks something you've never done",
    low: "I'd rather stick to what I know", high: "That's the point" },
  { id: "q6", trait: "planner",
    prompt: "Plans change on the day",
    low: "That throws me", high: "Fine, I'll go with it" },
];

/** Answers are 0–4 on a five-point scale, keyed by question id. */
export type QuizAnswers = Record<string, number>;

export function scoreQuiz(answers: QuizAnswers): Traits {
  const totals: Record<string, { sum: number; n: number }> = {};
  for (const q of QUIZ) {
    const raw = answers[q.id];
    if (raw === undefined) continue;
    const v = Math.max(0, Math.min(4, raw)) / 4;
    totals[q.trait] ??= { sum: 0, n: 0 };
    totals[q.trait]!.sum += v;
    totals[q.trait]!.n += 1;
  }
  // An untouched trait sits in the middle rather than at an extreme.
  return Object.fromEntries(
    TRAITS.map((t) => [t, totals[t] ? totals[t]!.sum / totals[t]!.n : 0.5]),
  ) as Traits;
}

export function quizComplete(answers: QuizAnswers): boolean {
  return QUIZ.every((q) => typeof answers[q.id] === "number");
}

// ─────────────────────────────────────────────────────────────────────────────
// Compatibility
// ─────────────────────────────────────────────────────────────────────────────

export const MATCH_WEIGHTS = {
  activities: 0.35,
  availability: 0.30,
  traits: 0.20,
  neighbourhood: 0.15,
} as const;

/** Singapore is small. A different neighbourhood is a nudge, not a wall. */
export const DIFFERENT_NEIGHBOURHOOD = 0.35;

export type Candidate = {
  user_id: string;
  activity_types: readonly string[];
  /** Free slots as "day-period" keys, e.g. "sat-evening". */
  availability: readonly string[];
  neighbourhood: string | null;
  traits: Traits;
  /** Everyone this person must not be grouped with, in either direction. */
  blocked: readonly string[];
  /** Used to break ties in favour of whoever has waited longest. */
  joined_at: string;
};

const jaccard = (a: readonly string[], b: readonly string[]): number => {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const shared = a.filter((x) => setB.has(x)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : shared / union;
};

/**
 * Trait similarity: 1 minus the mean absolute difference.
 *
 * Similarity rather than complementarity is deliberate. People who want the
 * same kind of evening turn up to it; pairing an introvert with an extrovert
 * reads well in theory and produces one person having a bad time.
 */
function traitSimilarity(a: Traits, b: Traits): number {
  const total = TRAITS.reduce((sum, t) => sum + Math.abs((a[t] ?? 0.5) - (b[t] ?? 0.5)), 0);
  return 1 - total / TRAITS.length;
}

export function compatibility(a: Candidate, b: Candidate): number {
  const activities = jaccard(a.activity_types, b.activity_types);
  const availability = jaccard(a.availability, b.availability);
  const traits = traitSimilarity(a.traits, b.traits);
  const neighbourhood =
    a.neighbourhood && b.neighbourhood && a.neighbourhood === b.neighbourhood
      ? 1
      : DIFFERENT_NEIGHBOURHOOD;

  return (
    MATCH_WEIGHTS.activities * activities +
    MATCH_WEIGHTS.availability * availability +
    MATCH_WEIGHTS.traits * traits +
    MATCH_WEIGHTS.neighbourhood * neighbourhood
  );
}

/** Blocks are symmetric and absolute — never a score, always a wall. */
export function blockedBetween(a: Candidate, b: Candidate): boolean {
  return a.blocked.includes(b.user_id) || b.blocked.includes(a.user_id);
}

// ─────────────────────────────────────────────────────────────────────────────
// Group formation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A first meet between strangers is group-only, minimum four — PRODUCT §8. Four
 * is not a preference: two strangers meeting is a different product with
 * different risks, and three leaves someone as the odd one out.
 */
export const MIN_GROUP_SIZE = 4;
export const MAX_GROUP_SIZE = 6;

export type FormedGroup = {
  members: string[];
  /** Mean pairwise compatibility across the group. */
  score: number;
  /** The activities everyone in the group listed. */
  shared_activities: string[];
};

export type MatchRunResult = {
  groups: FormedGroup[];
  /** Left in the pool: not enough compatible people yet. */
  unmatched: string[];
};

function meanPairwise(members: readonly Candidate[]): number {
  if (members.length < 2) return 0;
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      sum += compatibility(members[i]!, members[j]!);
      pairs += 1;
    }
  }
  return sum / pairs;
}

function sharedActivities(members: readonly Candidate[]): string[] {
  if (members.length === 0) return [];
  return members
    .slice(1)
    .reduce<string[]>(
      (acc, m) => acc.filter((a) => m.activity_types.includes(a)),
      [...members[0]!.activity_types],
    )
    .sort();
}

/**
 * Forms groups from the pool.
 *
 * Seeds each group with whoever has waited longest rather than with the most
 * compatible pair. Seeding on compatibility would let the same well-matched
 * cluster form first every run and leave the awkward-to-place waiting forever;
 * seeding on wait time means nobody starves, which matters more than a slightly
 * higher mean score.
 *
 * A group below `MIN_GROUP_SIZE` is never formed — those people go back in the
 * pool for the next run.
 */
export function formGroups(
  pool: readonly Candidate[],
  opts: { minSize?: number; maxSize?: number; minScore?: number } = {},
): MatchRunResult {
  const minSize = opts.minSize ?? MIN_GROUP_SIZE;
  const maxSize = opts.maxSize ?? MAX_GROUP_SIZE;
  const minScore = opts.minScore ?? 0;

  const waiting = [...pool].sort((a, b) => a.joined_at.localeCompare(b.joined_at));
  const taken = new Set<string>();
  const groups: FormedGroup[] = [];

  for (const seed of waiting) {
    if (taken.has(seed.user_id)) continue;

    const members = [seed];
    // Greedily add whoever fits the group best, as the mean over current members.
    for (;;) {
      if (members.length >= maxSize) break;

      let best: { candidate: Candidate; score: number } | null = null;
      for (const c of waiting) {
        if (taken.has(c.user_id) || members.some((m) => m.user_id === c.user_id)) continue;
        if (members.some((m) => blockedBetween(m, c))) continue;

        const score =
          members.reduce((sum, m) => sum + compatibility(m, c), 0) / members.length;
        if (!best || score > best.score) best = { candidate: c, score };
      }

      if (!best || best.score < minScore) break;
      members.push(best.candidate);
    }

    if (members.length < minSize) continue;

    for (const m of members) taken.add(m.user_id);
    groups.push({
      members: members.map((m) => m.user_id),
      score: meanPairwise(members),
      shared_activities: sharedActivities(members),
    });
  }

  return {
    groups,
    unmatched: waiting.filter((c) => !taken.has(c.user_id)).map((c) => c.user_id),
  };
}

/** A name for a freshly matched group. Nobody wants to land in "Group 7". */
export function suggestGroupName(shared: readonly string[], neighbourhood?: string | null): string {
  const activity = shared[0];
  if (activity && neighbourhood) return `${neighbourhood} ${activity}`;
  if (activity) return `The ${activity} group`;
  if (neighbourhood) return `${neighbourhood} crew`;
  return "Your new group";
}

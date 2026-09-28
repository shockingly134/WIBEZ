/**
 * The Wibez meter — show-up reliability plus conduct.
 *
 * Pure and tested, for the same reason `priority.ts` is: the meter is a
 * ranking input (PRODUCT §5), so it decides where your hours go. It has to be
 * inspectable and tunable without a migration.
 *
 * The weights are deliberately asymmetric. One no-show costs four activities'
 * worth of credit, because a no-show is the failure the product exists to
 * prevent — the rest of the group turned up and paid.
 */

export const WIBEZ_BASELINE = 60;
export const WIBEZ_MIN = 0;
export const WIBEZ_MAX = 100;

export const WIBEZ_WEIGHTS = {
  attended: 3,
  no_show: -12,
  conduct_flag: -10,
} as const;

export type AttendanceOutcome = "attended" | "no_show" | "excused";

export type WibezCounts = {
  attended_count: number;
  no_show_count: number;
  /** Upheld reports. An open report is not a flag — triage decides. */
  conduct_flags: number;
};

const clamp = (n: number) => Math.max(WIBEZ_MIN, Math.min(WIBEZ_MAX, n));

/**
 * An `excused` outcome is deliberately absent from the arithmetic: telling the
 * group in time is the behaviour we want, so it should cost nothing — but it
 * should not earn credit either.
 */
export function wibezScore(counts: WibezCounts): number {
  return clamp(
    Math.round(
      WIBEZ_BASELINE +
        counts.attended_count * WIBEZ_WEIGHTS.attended +
        counts.no_show_count * WIBEZ_WEIGHTS.no_show +
        counts.conduct_flags * WIBEZ_WEIGHTS.conduct_flag,
    ),
  );
}

/** Applies one outcome to a running tally. */
export function applyOutcome(counts: WibezCounts, outcome: AttendanceOutcome): WibezCounts {
  switch (outcome) {
    case "attended": return { ...counts, attended_count: counts.attended_count + 1 };
    case "no_show":  return { ...counts, no_show_count: counts.no_show_count + 1 };
    case "excused":  return { ...counts };
  }
}

/**
 * What a member sees on their profile, in words rather than a bare number.
 *
 * The "good" floor is the baseline, so a brand-new member is never shown a
 * label that reads like a warning about someone who has done nothing yet.
 */
export function wibezBand(score: number): "excellent" | "good" | "fair" | "poor" {
  if (score >= 85) return "excellent";
  if (score >= WIBEZ_BASELINE) return "good";
  if (score >= 40) return "fair";
  return "poor";
}

/**
 * Group reliability as `priority.ts` consumes it — the median member score.
 * A group with no scored members is treated as new, not as bad.
 */
export function groupReliability(scores: readonly number[]): number {
  if (scores.length === 0) return WIBEZ_BASELINE;
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : sorted[mid]!;
}

/**
 * The current run of activities attended without a no-show, and the best run so
 * far.
 *
 * People repeat what is visible and socially reinforced and drop what stays
 * private, so the meter needs something that moves every time you turn up
 * rather than a score that creeps. An excused absence does not break a run —
 * telling the group in time is the behaviour we want, and punishing it would
 * teach people to say nothing instead.
 *
 * `outcomes` is oldest-first.
 */
export function streaks(outcomes: readonly AttendanceOutcome[]): {
  current: number;
  best: number;
} {
  let current = 0;
  let best = 0;
  for (const outcome of outcomes) {
    if (outcome === "attended") {
      current += 1;
      if (current > best) best = current;
    } else if (outcome === "no_show") {
      current = 0;
    }
    // `excused` carries the run without extending it.
  }
  return { current, best };
}

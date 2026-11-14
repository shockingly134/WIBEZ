import { parseDecimalCents } from "@wibez/core";

/**
 * Per-head budget typed into the plan composer, as integer cents (CLAUDE.md
 * rule 2). A blank field means no budget (0). Anything that is not a plain
 * non-negative amount with at most two decimals returns null so the caller can
 * ask again instead of silently rounding or stripping a sign.
 */
export function parseBudgetCents(input: string): number | null {
  if (input.trim() === "") return 0;
  return parseDecimalCents(input);
}

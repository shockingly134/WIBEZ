/**
 * Receipt safety gate — ARCHITECTURE §6, CLAUDE.md rule 8.
 *
 * The model writes prose; SQL computes every number. This file is the check
 * that keeps those two apart: every currency figure appearing in generated copy
 * must appear verbatim in the computed set, or the receipt is rejected.
 *
 * Pure, so it runs in CI without a database or an API key.
 */

/**
 * Any Singapore-dollar figure a model might write: `S$14`, `$14.00`, `SGD 14`,
 * `14.50 SGD`, and the same with thousands separators.
 */
const CURRENCY_PATTERN =
  /(?:(?:S\$|SGD|\$)\s*\d[\d,]*(?:\.\d{1,2})?)|(?:\d[\d,]*(?:\.\d{1,2})?\s*(?:SGD|dollars?))/gi;

/** `1234` cents becomes `S$12.34`. Never floats — CLAUDE.md rule 2. */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}S$${Math.floor(abs / 100).toLocaleString("en-SG")}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Reduce a written figure to a comparable form: currency marker and separators
 * dropped, cents always present. `S$14`, `$14.00` and `SGD 14.00` all collapse
 * to `1400`, so a model writing "$14" against a computed "S$14.00" passes.
 */
function normaliseFigure(raw: string): string | null {
  const digits = raw.replace(/[^\d.]/g, "");
  if (digits === "" || digits === ".") return null;
  const [whole, frac = ""] = digits.split(".");
  const cents = `${frac}00`.slice(0, 2);
  return `${String(Number(whole))}${cents}`;
}

export function extractFigures(text: string): string[] {
  return (text.match(CURRENCY_PATTERN) ?? []).map((m) => m.trim());
}

export type ReceiptValidation = {
  valid: boolean;
  /** figures written by the model that are not in the computed set */
  invented: string[];
  /** every figure found in the prose, as written */
  found: string[];
};

/**
 * @param generatedCopy the model's prose sections (summary, inclusions, …)
 * @param computedCents every currency figure the database computed, in cents
 */
export function validateReceiptCopy(
  generatedCopy: Record<string, string> | string[],
  computedCents: readonly number[],
): ReceiptValidation {
  const sections = Array.isArray(generatedCopy)
    ? generatedCopy
    : Object.values(generatedCopy);

  const allowed = new Set<string>();
  for (const cents of computedCents) {
    const n = normaliseFigure(formatCents(cents));
    if (n) allowed.add(n);
  }

  const found: string[] = [];
  const invented: string[] = [];
  for (const section of sections) {
    for (const figure of extractFigures(section ?? "")) {
      found.push(figure);
      const n = normaliseFigure(figure);
      if (n === null || !allowed.has(n)) invented.push(figure);
    }
  }

  return { valid: invented.length === 0, invented, found };
}

export class InventedFigureError extends Error {
  constructor(readonly invented: string[]) {
    super(
      `Receipt rejected: ${invented.length} figure(s) in the generated copy do not ` +
        `appear in the computed totals: ${invented.join(", ")}`,
    );
    this.name = "InventedFigureError";
  }
}

/** Throws rather than returning, for the issue path. */
export function assertReceiptCopy(
  generatedCopy: Record<string, string> | string[],
  computedCents: readonly number[],
): void {
  const result = validateReceiptCopy(generatedCopy, computedCents);
  if (!result.valid) throw new InventedFigureError(result.invented);
}

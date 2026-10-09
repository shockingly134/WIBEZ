/** Parse a decimal amount exactly; never strip signs or silently round input. */
export function parseDecimalCents(value: string, allowNegative = false): number | null {
  const input = value.trim();
  const pattern = allowNegative ? /^-?\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.\d{1,2})?$/;
  if (!pattern.test(input)) return null;
  const negative = input.startsWith("-");
  const [whole, fraction = ""] = input.replace(/^-/, "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? (negative ? -cents : cents) : null;
}

/**
 * Offline evaluation: every recorded fixture through the gate, with a report of
 * how many options survive and why the others were dropped. No provider is
 * called. Run with `pnpm --filter @wibez/ai test`.
 */
import { describe, expect, it } from "vitest";
import { gateSuggestions } from "./gate";
import { prepareResults } from "./prompt";
import { MODEL_OUTPUTS, RESULTS } from "./fixtures";

describe("offline suggestion evaluation", () => {
  const shown = prepareResults(RESULTS);
  const rows = Object.entries(MODEL_OUTPUTS).map(([name, f]) => {
    const r = gateSuggestions({ raw: f.raw, results: shown, budgetCapCents: f.budgetCapCents ?? null });
    const reasons = [
      ...r.dropped.map((d) => `dropped:${d.reason}`),
      ...(r.ok ? r.suggestions.flatMap((s) => s.neutralised.map((n) => `neutralised:${n.field}:${n.reason}`)) : [`failed:${r.code}`]),
    ];
    return { name, expected: f.expect, survived: r.ok ? r.suggestions.length : 0, failed: r.ok ? undefined : r.code, reasons };
  });

  it("matches the expected survivors for every fixture", () => {
    console.info(
      "Suggestion gate evaluation\n" +
      rows.map((r) => `  ${r.name.padEnd(20)} survived ${r.survived}  ${r.reasons.join(", ") || "-"}`).join("\n") +
      `\n  total survived ${rows.reduce((n, r) => n + r.survived, 0)} across ${rows.length} fixtures`,
    );
    for (const r of rows) {
      expect({ name: r.name, survived: r.survived, failed: r.failed }).toEqual({ name: r.name, survived: r.expected.survive, failed: r.expected.fail });
    }
  });

  it("never lets an unsourced number, a booking word or an availability claim through", () => {
    for (const f of Object.values(MODEL_OUTPUTS)) {
      const r = gateSuggestions({ raw: f.raw, results: shown, budgetCapCents: f.budgetCapCents ?? null });
      if (!r.ok) continue;
      for (const s of r.suggestions) {
        const source = shown.find((x) => x.url.replace(/\/$/, "").split("#")[0] === s.source_url)!;
        expect(source).toBeTruthy();
        if (s.price_min_cents !== null) expect(source.content).toMatch(new RegExp(String((s.price_min_cents / 100)).replace(".", "\\.")));
        expect(`${s.title} ${s.why_it_fits}`).not.toMatch(/booked|reserved|confirmed|available/i);
        expect(["not_checked", "hours_listed"]).toContain(s.availability);
      }
    }
  });
});

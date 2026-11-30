import { describe, expect, it } from "vitest";
import { checkModelVerdict, codeVerdict, combine, loadFitLimits, venueForFit } from "./fit-check";

const venue = "Starlight KTV party rooms from $28++ per pax · halal-certified kitchen · seafood platters";
describe("Would this work for me?", () => {
  const limits = { limitCents: 2000, comfortCents: 1500, halalRequired: true };
  const source = { source_title: "Example dinner menu", hours_snippet: "Dinner served from 6 pm", price_min_cents: 1500, price_max_cents: 2500 };
  it("ignores generated halal and tax claims when deriving venue evidence", () => {
    const generated = { ...source, title: "Halal-certified $15++ dinner", venue_name: "Halal kitchen", area: "Halal quarter" };
    const evidence = venueForFit(generated);
    expect(evidence.halalStated).toBe(false);
    expect(evidence.perHeadCents).toBe(2500);
    expect(evidence.venueText).not.toContain("Halal");
    expect(codeVerdict({ ...limits, limitCents: 5000 }, evidence)?.verdict).toBe("unknown");
  });
  it("uses quoted source halal/tax facts, including the upper price bound", () => {
    expect(venueForFit({ ...source, source_title: "$15–25++ · halal-certified" })).toMatchObject({ halalStated: true, minPerHeadCents: 1799, perHeadCents: 2998 });
  });
  it("does not certify a price range crossing the member's limit", () => {
    const verdict = codeVerdict({ ...limits, halalRequired: false }, venueForFit(source));
    expect(verdict).toMatchObject({ verdict: "unknown" });
    expect(verdict?.reason).toContain("Confirm the final price");
    expect(combine(verdict, { verdict: "fits", reason: "Your note fits", evidence: "dinner", by: "model" }).verdict).toBe("unknown");
    expect(codeVerdict({ ...limits, halalRequired: false }, venueForFit({ ...source, price_min_cents: 2200 }))?.verdict).toBe("clash");
  });
  it("keeps a missing price unknown when the member has a budget", () => {
    const verdict = codeVerdict({ ...limits, halalRequired: false }, venueForFit({ ...source, price_min_cents: null, price_max_cents: null }));
    expect(verdict?.verdict).toBe("unknown");
  });
  it("distinguishes successfully read empty limits from an unavailable API", async () => {
    expect(await loadFitLimits(async () => ({ budget_limit_cents: null, budget_comfort_cents: null, halal_required: false }))).toEqual({ limitCents: null, comfortCents: null, halalRequired: false });
    await expect(loadFitLimits(async () => { throw new Error("synthetic network failure"); })).rejects.toThrow("synthetic network failure");
  });
  it("code says clash over the limit, stretch over comfort, unknown halal", () => {
    expect(codeVerdict({ limitCents: 3000, comfortCents: 2000, halalRequired: false }, { perHeadCents: 3357, halalStated: true, venueText: venue })?.verdict).toBe("clash");
    expect(codeVerdict({ limitCents: 5000, comfortCents: 3000, halalRequired: false }, { perHeadCents: 3357, halalStated: true, venueText: venue })?.verdict).toBe("stretch");
    expect(codeVerdict({ limitCents: null, comfortCents: null, halalRequired: true }, { perHeadCents: null, halalStated: false, venueText: venue })?.verdict).toBe("unknown");
    expect(codeVerdict({ limitCents: 5000, comfortCents: 4000, halalRequired: true }, { perHeadCents: 3357, halalStated: true, venueText: venue })).toBeNull();
  });
  it("keeps the model's verdict only with real evidence", () => {
    expect(checkModelVerdict({ verdict: "clash", reason: "Seafood only", evidence_quote: "seafood platters" }, "no seafood pls", venue).verdict).toBe("clash");
    expect(checkModelVerdict({ verdict: "clash", reason: "Made up", evidence_quote: "pork only" }, "no seafood", venue).verdict).toBe("unknown");
    expect(checkModelVerdict({ verdict: "fits", reason: "ok", evidence_quote: "" }, "", venue).verdict).toBe("unknown");
  });
  it("takes the stricter answer", () => {
    const stretch = { verdict: "stretch" as const, reason: "a", evidence: null, by: "code" as const };
    const clash = { verdict: "clash" as const, reason: "b", evidence: "x", by: "model" as const };
    expect(combine(stretch, clash).verdict).toBe("clash");
    expect(combine(null, null).verdict).toBe("unknown");
  });
});

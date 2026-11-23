import { describe, expect, it } from "vitest";
import { checkModelVerdict, codeVerdict, combine } from "./fit-check";

const venue = "Starlight KTV party rooms from $28++ per pax · halal-certified kitchen · seafood platters";
describe("Would this work for me?", () => {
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

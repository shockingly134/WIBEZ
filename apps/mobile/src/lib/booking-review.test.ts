import { describe, expect, it } from "vitest";
import { bookingReviewCardMeta, fitNoteText, isStale, moneyRows, rankedOrder, taxesLine } from "./booking-review";

const m = { listed_cents: 4000, taxes: "plus_plus" as const, per_head_cents: 4796, headcount: 5, group_total_cents: 23_980, deposit_cents: 10_000, minimum_spend_cents: null };

describe("booking review copy", () => {
  it("shows the listed ++ price, the all-in figures and skips missing ones", () => {
    expect(moneyRows(m).map((r) => [r.label, r.value])).toEqual([
      ["Listed price", "S$40.00++"], ["Per person", "S$47.96"], ["Group total (5)", "S$239.80"], ["Deposit", "S$100.00"],
    ]);
    expect(taxesLine(m)).toMatch(/10% service charge and 9% GST/);
  });
  it("says price not listed instead of zero", () => {
    expect(moneyRows({ ...m, listed_cents: null, per_head_cents: null, group_total_cents: null })[0]).toEqual({ label: "Per person", value: "Price not listed" });
  });
  it("words the private fit note", () => {
    expect(fitNoteText({ kind: "over_limit", by_cents: 296 })).toEqual({ text: "Over your limit by S$2.96", tone: "bad" });
    expect(fitNoteText({ kind: "fits" }).tone).toBe("good");
  });
  it("reads only booking_review host messages", () => {
    const meta = { card: "booking_review", review_id: "6f1d7c3e-1b0a-4c2e-9d3f-111111111111", set_id: "6f1d7c3e-1b0a-4c2e-9d3f-222222222222" };
    expect(bookingReviewCardMeta({ kind: "host", meta, deleted: false })).toEqual(meta);
    expect(bookingReviewCardMeta({ kind: "user", meta, deleted: false } as never)).toBeNull();
  });
  it("flags a check older than a day", () => {
    expect(isStale({ checked_at: "2026-11-20T00:00:00Z" }, Date.parse("2026-11-21T01:00:00Z"))).toBe(true);
    expect(isStale({ checked_at: "2026-11-21T00:00:00Z" }, Date.parse("2026-11-21T01:00:00Z"))).toBe(false);
  });
  it("orders options by the engine, leaving unknown ones at the end", () => {
    const opts = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const ranking = { set_id: "s", mode: "include" as const, order: ["c", "a"], top: "c", top_attend_count: 3, member_count: 3, travel_checked: false, params_version: 2, release_view: "full" as const };
    expect(rankedOrder(opts, ranking).map((o) => o.id)).toEqual(["c", "a", "b"]);
    expect(rankedOrder(opts, { ...ranking, mode: "too_few_members" }).map((o) => o.id)).toEqual(["a", "b", "c"]);
  });
});

import { directionsUrl } from "./plan-suggestions";
describe("directions link", () => {
  it("sends only the venue, never an origin, and asks for transit", () => {
    const url = directionsUrl("Starlight KTV (demo)", "Bugis");
    expect(url).toBe("https://www.google.com/maps/dir/?api=1&destination=Starlight%20KTV%20(demo)%2C%20Bugis%2C%20Singapore&travelmode=transit");
    expect(url).not.toContain("origin");
  });
});

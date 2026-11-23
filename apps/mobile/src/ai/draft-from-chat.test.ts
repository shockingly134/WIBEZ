import { describe, expect, it } from "vitest";
import { applyBrief, centsFromPhrase, chatTranscript, datesFromPhrase, headcountFromPhrase, resolveBrief, stripNames } from "./draft-from-chat";
import { initialState } from "@/lib/plan-composer";

// Mon 23 Nov 2026, 10:00 Singapore time.
const NOW = EVAL_NOW;
const TODAY = { year: 2026, month: 11, day: 23 };
const brief = (o: Partial<{ activity_phrase: string; day_phrases: string[]; headcount_phrase: string; budget_phrase: string; description: string }>) =>
  ({ activity_phrase: "", day_phrases: [], headcount_phrase: "", budget_phrase: "", description: "", ...o });

import { EVAL_NOW, FIXTURES, scoreBrief } from "./eval/fixtures";


describe("Draft from chat: resolveBrief", () => {
  for (const [i, f] of FIXTURES.entries()) {
    it(`fixture ${i + 1}: ${f.chat.split("\n")[0]}`, () => {
      expect(resolveBrief(f.out, f.chat, NOW)).toMatchObject(f.expect);
    });
  }

  it("scores every field right on all 20 fixtures with the reference phrases", () => {
    expect(FIXTURES).toHaveLength(20);
    for (const f of FIXTURES) {
      const score = scoreBrief(f.expect, resolveBrief(f.out, f.chat, NOW));
      for (const k of Object.keys(f.expect) as (keyof typeof score)[]) if (k in score) expect(score[k], `${f.chat} ${k}`).toBe(true);
    }
  });

  it("drops any phrase the model made up", () => {
    const r = resolveBrief(brief({ activity_phrase: "skydiving", headcount_phrase: "20 of us" }), "Ali: dinner?", NOW);
    expect(r).toMatchObject({ activity_type: null, headcount: null });
  });

  it("removes members' names from the vibe line", () => {
    expect(stripNames("Ali and Mei want something chill", ["Ali Rahman", "Mei Tan"])).toBe("and want something chill");
  });

  it("reads money, headcount and days", () => {
    expect(centsFromPhrase("below 40")).toBe(4000);
    expect(centsFromPhrase("S$25.50 each")).toBe(2550);
    expect(headcountFromPhrase("five of us")).toBe(5);
    expect(headcountFromPhrase("1 person")).toBeNull();
    expect(datesFromPhrase("next weekend", TODAY).map((d) => d.date)).toEqual(["2026-12-05", "2026-12-06"]);
  });

  it("builds a transcript of recent messages only, newest kept when cut", () => {
    const msg = (author_name: string, body: string, daysAgo: number, kind = "text") =>
      ({ author_name, body, kind: kind as "text", deleted: false, created_at: new Date(NOW - daysAgo * 86_400_000).toISOString() });
    const t = chatTranscript([msg("Old", "ancient", 20), msg("Ali", "sat?", 1), msg("W", "options", 1, "host"), msg("Mei", "ok", 0)], NOW, 1000);
    expect(t).toBe("Ali: sat?\nMei: ok");
    expect(chatTranscript([msg("Ali", "a".repeat(50), 1), msg("Mei", "ok", 0)], NOW, 20)).toBe("Mei: ok");
  });

  it("pours the brief into the composer, skipping past times", () => {
    const r = resolveBrief(FIXTURES[0]!.out, FIXTURES[0]!.chat, NOW);
    const s = applyBrief(initialState(), r, NOW);
    expect(s.activity).toBe("karaoke");
    expect(s.headcount).toBe(5);
    expect(s.budget).toEqual({ kind: "other", text: "30" });
    expect(s.selected).toEqual(["2026-11-28T11:00:00.000Z"]);
    const past = applyBrief(initialState(), { ...r, windows: [{ date: "2026-11-23", slot: "morning" }] }, NOW);
    expect(past.selected).toEqual([]);
  });
});

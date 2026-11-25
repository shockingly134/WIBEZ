import { describe, expect, it } from "vitest";
import { ChatBriefModelOutputSchema } from "@wibez/core";
import { resolveBrief } from "./draft-from-chat";
import { FIXTURES } from "./eval/fixtures";
import {
  DEFAULT_EXAMPLES, EXAMPLES_MAX, EXAMPLES_RESERVE_CHARS, SINGLISH_EXAMPLES,
  exampleTokens, pickExamples, promptWithExamples,
} from "./singlish-examples";

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim();
const jaccard = (a: Set<string>, b: Set<string>) => {
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared / (a.size + b.size - shared || 1);
};

describe("Singlish example bank", () => {
  it("answers in the task's own schema, copying every phrase from its own chat", () => {
    for (const e of SINGLISH_EXAMPLES) {
      expect(ChatBriefModelOutputSchema.safeParse(e.out).success).toBe(true);
      const phrases = [e.out.activity_phrase, ...e.out.day_phrases, e.out.headcount_phrase, e.out.budget_phrase].filter(Boolean);
      for (const p of phrases) expect(norm(e.chat), `${p} in: ${e.chat}`).toContain(norm(p));
    }
  });

  it("never shows a speaker's name in the vibe line", () => {
    for (const e of SINGLISH_EXAMPLES) {
      const names = e.chat.split("\n").map((l) => l.split(":")[0]!.trim().toLowerCase());
      for (const n of names) expect(e.out.description.toLowerCase()).not.toContain(n);
    }
  });

  it("is kept apart from the 20 eval fixtures, so the eval is not shown its answers", () => {
    for (const e of SINGLISH_EXAMPLES) {
      for (const f of FIXTURES) {
        expect(norm(e.chat)).not.toBe(norm(f.chat));
        expect(jaccard(exampleTokens(e.chat), exampleTokens(f.chat)), `${e.chat}\n~\n${f.chat}`).toBeLessThan(0.34);
        // Compared with what the fixture expects, not its mock model output (one mock invents "laser tag" on purpose).
        if (e.out.activity_phrase && f.expect.activity_type) expect(norm(e.out.activity_phrase)).not.toBe(norm(f.expect.activity_type));
        if (e.out.activity_phrase) expect(norm(f.chat)).not.toContain(norm(e.out.activity_phrase));
      }
    }
  });

  it("fits three of the longest examples into the room held back for them", () => {
    const longest = [...SINGLISH_EXAMPLES].sort((a, b) => b.chat.length - a.chat.length).slice(0, EXAMPLES_MAX);
    expect(promptWithExamples("", longest, 100_000).length).toBeLessThanOrEqual(EXAMPLES_RESERVE_CHARS);
  });
});

describe("pickExamples", () => {
  it("picks the examples that share the chat's words, the same way every time", () => {
    const chat = "Nisha: last sat the karaoke damn shiok\nOmar: this round try ice skating? sun can";
    const picked = pickExamples(chat);
    expect(picked).toHaveLength(3);
    expect(picked[0]).toBe(SINGLISH_EXAMPLES[1]);
    expect(pickExamples(chat)).toEqual(picked);
  });

  it("ignores speaker names when matching", () => {
    expect(exampleTokens("Hafiz: hello\nCheryl: hi")).toEqual(new Set(["hello", "hi"]));
  });

  it("falls back to the default traps when nothing matches", () => {
    expect(pickExamples("Zed: qwerty")).toEqual(DEFAULT_EXAMPLES.map((i) => SINGLISH_EXAMPLES[i]));
  });

  it("returns none when switched off, and never more than three", () => {
    expect(pickExamples("bowling sat", 0)).toEqual([]);
    expect(pickExamples("bowling sat", 9)).toHaveLength(EXAMPLES_MAX);
  });

  it("gives every eval fixture three examples", () => {
    for (const f of FIXTURES) expect(pickExamples(f.chat)).toHaveLength(3);
  });
});

describe("promptWithExamples", () => {
  const chat = "Ben: bowling sat? 4 of us";

  it("puts the examples first and the chat last", () => {
    const p = promptWithExamples(chat, pickExamples(chat), 10_000);
    expect(p.endsWith(`Now this chat:\n\n${chat}`)).toBe(true);
    expect(p).toContain("copy phrases ONLY from the chat after them");
    expect(p.match(/^Chat:/gm)).toHaveLength(3);
  });

  it("drops examples from the end until it fits, and is the bare chat when none fit", () => {
    const three = promptWithExamples(chat, pickExamples(chat), 10_000);
    const smaller = promptWithExamples(chat, pickExamples(chat), three.length - 1);
    expect(smaller.length).toBeLessThan(three.length);
    expect(smaller.match(/^Chat:/gm)!.length).toBeLessThan(3);
    expect(promptWithExamples(chat, pickExamples(chat), chat.length + 5)).toBe(chat);
    expect(promptWithExamples(chat, [], 10_000)).toBe(chat);
  });

  it("cannot leak an example into the brief: phrases not in the real chat are dropped", () => {
    const now = Date.UTC(2026, 10, 23, 2, 0);
    const copied = { ...SINGLISH_EXAMPLES[0]!.out };
    const brief = resolveBrief(copied, chat, now);
    expect(brief.activity_type).toBeNull();
    expect(brief.headcount).toBeNull();
    expect(brief.budget_cap_cents).toBeNull();
    expect(brief.windows).toEqual([]); // "sat night" is not in this chat, even though "sat" is.
  });
});

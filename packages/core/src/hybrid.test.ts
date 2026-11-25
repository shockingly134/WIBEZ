import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  CHAT_BRIEF_RESPONSE_SCHEMA,
  ChatBriefModelOutputSchema,
  FIT_VERDICT_RESPONSE_SCHEMA,
  FitVerdictModelOutputSchema,
  FitVerdictSchema,
  HybridTaskSchema,
  LIMITS_NOTE_RESPONSE_SCHEMA,
  LimitsNoteModelOutputSchema,
  TASK_DATA_CLASS,
  isDeviceOnly,
} from "./hybrid";

type JsonSchema = { properties: Record<string, { type: string; enum?: readonly string[] }>; required: readonly string[] };

/** The schema a model sees must describe exactly the object Zod accepts. */
function expectParity(json: JsonSchema, zod: z.ZodObject<z.ZodRawShape>) {
  const zodKeys = Object.keys(zod.shape).sort();
  expect(Object.keys(json.properties).sort()).toEqual(zodKeys);
  expect([...json.required].sort()).toEqual(zodKeys);
}

describe("model output schemas", () => {
  it("chat brief: the model schema and its Zod twin list the same required keys", () => {
    expectParity(CHAT_BRIEF_RESPONSE_SCHEMA, ChatBriefModelOutputSchema);
  });

  it("fit verdict: the model schema and its Zod twin agree, enum included", () => {
    expectParity(FIT_VERDICT_RESPONSE_SCHEMA, FitVerdictModelOutputSchema);
    expect(FIT_VERDICT_RESPONSE_SCHEMA.properties.verdict.enum).toEqual(FitVerdictSchema.options);
  });

  it("limits from a note: the model schema and its Zod twin list the same required keys", () => {
    expectParity(LIMITS_NOTE_RESPONSE_SCHEMA, LimitsNoteModelOutputSchema);
  });

  it("uses no keyword the two model APIs disagree on", () => {
    const text = JSON.stringify([CHAT_BRIEF_RESPONSE_SCHEMA, FIT_VERDICT_RESPONSE_SCHEMA, LIMITS_NOTE_RESPONSE_SCHEMA]);
    expect(text).not.toMatch(/nullable|anyOf|oneOf|"null"/);
  });

  it("rejects extra keys and nulls", () => {
    const ok = { activity_phrase: "", day_phrases: [], headcount_phrase: "", budget_phrase: "", description: "" };
    expect(ChatBriefModelOutputSchema.safeParse(ok).success).toBe(true);
    expect(ChatBriefModelOutputSchema.safeParse({ ...ok, names: ["Ali"] }).success).toBe(false);
    expect(ChatBriefModelOutputSchema.safeParse({ ...ok, budget_phrase: null }).success).toBe(false);
    expect(ChatBriefModelOutputSchema.safeParse({ ...ok, day_phrases: ["a", "b", "c", "d", "e", "f"] }).success).toBe(false);
  });
});

describe("data classes", () => {
  it("raw chat and private limits are device-only; the brief is public", () => {
    expect(isDeviceOnly("draft_from_chat")).toBe(true);
    expect(isDeviceOnly("fit_check")).toBe(true);
    expect(isDeviceOnly("limits_from_note")).toBe(true);
    expect(isDeviceOnly("compose_options")).toBe(false);
  });

  it("every task has a class", () => {
    for (const task of HybridTaskSchema.options) expect(TASK_DATA_CLASS[task]).toBeDefined();
  });
});

import { cleanShareNote } from "./plan-suggestions";
describe("share note", () => {
  it("never carries a number, price or booking word", () => {
    expect(cleanShareNote("Karaoke at $28++ on Sat 7pm, booked for 5!")).toBe("Karaoke at ++ on Sat pm, for!");
    expect(cleanShareNote("Vote for your fave, see you there")).toBe("Vote for your fave, see you there");
  });
});

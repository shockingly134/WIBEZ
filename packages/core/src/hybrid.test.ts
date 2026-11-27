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
  TASK_CLOUD_FIELDS,
  TASK_DATA_CLASS,
  disallowedCloudFields,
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

describe("cloud field allow-list", () => {
  it("lets device-only tasks send nothing to the cloud", () => {
    for (const task of HybridTaskSchema.options) if (isDeviceOnly(task)) expect(TASK_CLOUD_FIELDS[task]).toEqual([]);
  });

  it("never lists chat, names, notes or limits for any task", () => {
    const banned = /chat|name|note|limit|budget|allerg|calendar|receipt/i;
    for (const task of HybridTaskSchema.options) for (const f of TASK_CLOUD_FIELDS[task]) expect(f, `${task}: ${f}`).not.toMatch(banned);
  });

  it("names any declared field that is not on the task's list", () => {
    expect(disallowedCloudFields("compose_options", ["plan fields", "search results"])).toEqual([]);
    expect(disallowedCloudFields("compose_options", ["plan fields", "chat"])).toEqual(["chat"]);
    expect(disallowedCloudFields("draft_from_chat", ["chat"])).toEqual(["chat"]);
    expect(disallowedCloudFields("share_note", [])).toEqual([]);
  });
});

import { SHARE_NOTE_MAX, SHARE_NOTE_TEMPLATE, cleanShareNote } from "./plan-suggestions";
describe("share note", () => {
  it("never carries a number, price or booking word", () => {
    expect(cleanShareNote("Karaoke at $28++ on Sat 7pm, booked for 5!")).toBe("Karaoke at ++ on Sat pm, for!");
    expect(cleanShareNote("Vote for your fave, see you there")).toBe("Vote for your fave, see you there");
  });

  it("has a fixed fallback line that already passes the same cleaning", () => {
    expect(cleanShareNote(SHARE_NOTE_TEMPLATE)).toBe(SHARE_NOTE_TEMPLATE);
    expect(SHARE_NOTE_TEMPLATE.length).toBeLessThanOrEqual(SHARE_NOTE_MAX);
  });
});

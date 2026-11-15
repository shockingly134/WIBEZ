import { describe, expect, it } from "vitest";
import { isAssistantDraft } from "./chat-labels";

describe("isAssistantDraft", () => {
  it("is true when the meta marks an approved assistant draft", () => {
    expect(isAssistantDraft({ meta: { assistant_draft: true, approved_by: "u" }, deleted: false })).toBe(true);
  });
  it("is false for ordinary messages, loose truthy values and deleted messages", () => {
    expect(isAssistantDraft({ meta: {}, deleted: false })).toBe(false);
    expect(isAssistantDraft({ meta: { assistant_draft: "true" }, deleted: false })).toBe(false);
    expect(isAssistantDraft({ meta: { assistant_draft: false }, deleted: false })).toBe(false);
    expect(isAssistantDraft({ meta: { assistant_draft: true }, deleted: true })).toBe(false);
  });
});

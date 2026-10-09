import { describe, it, expect } from "vitest";
import { findMentions, mergeMessages, ChatMessageSchema } from "../chat";
describe("chat reconciliation and mentions", () => {
 it("matches longest complete name and ignores email/interior prefixes", () => {
  const members = [{ id: "short", display_name: "Wei" }, { id: "long", display_name: "Wei Ming" }];
  expect(findMentions("@Wei Ming yes; mail@Wei.com @Weird no", members)).toEqual(["long"]);
  expect(findMentions("@Wei, yes", members)).toEqual(["short"]);
 });
 it("refreshes duplicate ids while preserving older loaded history", () => {
  const m = (id: string, body: string) => ChatMessageSchema.parse({ id, thread_id: "t", author_id: "u", author_name: "U", body, kind: "text", created_at: "2026-01-01T00:00:00Z" });
  expect(mergeMessages([m("1", "old"), m("2", "before")], [m("2", "edited")]).map(x => x.body)).toEqual(["old", "edited"]);
 });
});

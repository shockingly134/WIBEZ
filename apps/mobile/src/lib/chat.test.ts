import { afterEach, describe, expect, it, vi } from "vitest";
const { api } = vi.hoisted(() => ({ api: { messages: vi.fn() } }));
vi.mock("./session", () => ({ api }));
import { chat } from "./chat";
import type { ChatMessage } from "@wibez/core";
const message = (id: string) => ({ id, thread_id: "thread", author_id: "user", author_name: "User", body: id, kind: "text", meta: {}, created_at: "2026-01-01T00:00:00Z", reactions: [], reply_to: null, edited_at: null, deleted: false, pinned_at: null, attachment_url: null, mentions: [] }) satisfies ChatMessage;
afterEach(() => { vi.useRealTimers(); api.messages.mockReset(); });
describe("chat subscription identity isolation", () => {
 it("does not remember delayed history from a previous account subscription", async () => {
  vi.useFakeTimers();
  let finishOldHistory!: (messages: ChatMessage[]) => void;
  api.messages.mockImplementation((_id, options) => options.before ? new Promise(resolve => { finishOldHistory = resolve; }) : Promise.resolve([]));
  const stopOld = chat.subscribe("group", () => {});
  await Promise.resolve();
  const oldHistory = chat.history("group", { before: "oldest" });
  stopOld();
  const receiveNew = vi.fn();
  const stopNew = chat.subscribe("group", receiveNew);
  await Promise.resolve();
  finishOldHistory([message("private-old-account")]);
  await oldHistory;
  await vi.advanceTimersByTimeAsync(3001);
  expect(api.messages.mock.calls.some(([, options]) => options.ids?.includes("private-old-account"))).toBe(false);
  expect(receiveNew.mock.calls.flatMap(([messages]) => messages).some((m: ChatMessage) => m.id === "private-old-account")).toBe(false);
  stopNew();
 });
 it("does not deliver a delayed poll after unsubscribe", async () => {
  let finish!: (messages: ChatMessage[]) => void;
  api.messages.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const receive = vi.fn(); const stop = chat.subscribe("group", receive);
  stop(); finish([message("old-account")]); await Promise.resolve(); await Promise.resolve();
  expect(receive).not.toHaveBeenCalled();
 });
});

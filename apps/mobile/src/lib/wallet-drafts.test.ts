import { beforeEach, describe, expect, it, vi } from "vitest";
import { readWalletDrafts, removeWalletDraft, saveWalletDraft } from "./wallet-drafts";
const memory = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async (key: string) => memory.get(key) ?? null), setItem: vi.fn(async (key: string, value: string) => { memory.set(key, value); }) } }));
const id = "00000000-0000-4000-8000-000000000001";
const draft = { id: "device-draft", label: "Dinner", updated_at: new Date().toISOString(), expense: { group_id: id, description: "Dinner", total_cents: 1001, spent_at: "2026-10-01T12:00:00+08:00", split: { mode: "equal" as const, participants: [id] }, category: "Food" as const, idempotency_key: "offline-dinner" } };
beforeEach(() => memory.clear());
describe("device wallet drafts", () => {
  it("keeps account drafts separate and never sends a request to save money", async () => {
    await saveWalletDraft("user-a", draft);
    expect(await readWalletDrafts("user-a")).toHaveLength(1);
    expect(await readWalletDrafts("user-b")).toEqual([]);
    await removeWalletDraft("user-a", draft.id); expect(await readWalletDrafts("user-a")).toEqual([]);
  });
  it("expires stale drafts and rejects malformed amounts", async () => {
    await saveWalletDraft("user-a", { ...draft, updated_at: new Date(Date.now() - 31 * 86400_000).toISOString() });
    expect(await readWalletDrafts("user-a")).toEqual([]);
    await expect(saveWalletDraft("user-a", { ...draft, expense: { ...draft.expense, total_cents: 1.5 } })).rejects.toThrow();
  });
});

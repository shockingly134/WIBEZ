import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@wibez/core";
import { walletCached } from "./wallet-cache";
const state = vi.hoisted(() => ({ token: "credential-a", memory: new Map<string, string>() }));
vi.mock("./session", () => ({ currentSessionToken: () => state.token, currentDevUser: () => null }));
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA256" }, digestStringAsync: async (_algorithm: string, value: string) => `hashed-${value}` }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async (key: string) => state.memory.get(key) ?? null, setItem: async (key: string, value: string) => { state.memory.set(key, value); } } }));
beforeEach(() => { state.token = "credential-a"; state.memory.clear(); });
describe("offline wallet composer context", () => {
  it("falls back only to the same credential's cached context", async () => {
    await walletCached("me", async () => ({ id: "person-a" }));
    const offline = async () => { throw new TypeError("Network unavailable"); };
    expect(await walletCached("me", offline)).toEqual({ id: "person-a" });
    state.token = "credential-b";
    await expect(walletCached("me", offline)).rejects.toThrow("Network unavailable");
  });
  it("never masks authentication or permission failures with cached data", async () => {
    await walletCached("members.group", async () => ["person-a"]);
    for (const status of [401, 403]) await expect(walletCached("members.group", async () => { throw new ApiClientError(status, "unauthenticated", "Access revoked"); })).rejects.toThrow("Access revoked");
  });
});

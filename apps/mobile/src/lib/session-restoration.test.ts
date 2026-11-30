import { afterEach, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), removeItem: vi.fn() } }));
vi.mock("./session-storage", () => ({ readStoredSession: storage.read, writeStoredSession: vi.fn(), clearStoredSession: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it("waits for saved credentials before concurrent first requests, including a deep link", async () => {
  vi.stubGlobal("__DEV__", false);
  let restore!: (token: string) => void;
  storage.read.mockReturnValueOnce(new Promise<string>(resolve => { restore = resolve; }));
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { id: "synthetic-member" } }) });
  vi.stubGlobal("fetch", fetch);
  const { api, loadSession, setSessionToken } = await import("./session");
  const first = api.me();
  const second = api.me();
  const rootReady = loadSession();
  await Promise.resolve();
  expect(fetch).not.toHaveBeenCalled();
  expect(storage.read).toHaveBeenCalledTimes(1);
  restore("synthetic-saved-session");
  await Promise.all([first, second, rootReady]);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const call of fetch.mock.calls) expect(call[1].headers.authorization).toBe("Session synthetic-saved-session");
  await setSessionToken(null);
  await api.me();
  expect(fetch.mock.calls[2]![1].headers.authorization).toBeUndefined();
  expect(storage.read).toHaveBeenCalledTimes(1); // sign-out cannot resurrect the stored session
});

it("allows the signed-out path when stored session reading fails", async () => {
  vi.stubGlobal("__DEV__", false);
  storage.read.mockRejectedValueOnce(new Error("storage unavailable"));
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: {} }) });
  vi.stubGlobal("fetch", fetch);
  const { api } = await import("./session");
  await api.me();
  expect(fetch.mock.calls[0]![1].headers.authorization).toBeUndefined();
});

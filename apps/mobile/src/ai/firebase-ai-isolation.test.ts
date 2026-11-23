import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firebasePublicConfig } from "@wibez/core";
const state = vi.hoisted(() => ({
  apps: [] as { name: string; options: Record<string, string> }[],
  fetch: vi.fn(), ai: vi.fn(), appCheck: vi.fn(), remote: vi.fn(),
}));
vi.mock("firebase/app", () => ({
  getApps: () => state.apps,
  initializeApp: (options: Record<string, string>, name = "[DEFAULT]") => { const app = { options, name }; state.apps.push(app); return app; },
}));
vi.mock("firebase/app-check", () => ({ ReCaptchaEnterpriseProvider: class {}, ReCaptchaV3Provider: class {}, initializeAppCheck: state.appCheck }));
vi.mock("firebase/ai", () => ({
  getAI: state.ai, getGenerativeModel: vi.fn(), GoogleAIBackend: class {}, AgentPlatformBackend: class {},
  InferenceMode: { ONLY_ON_DEVICE: "only_on_device", PREFER_ON_DEVICE: "prefer_on_device", PREFER_IN_CLOUD: "prefer_in_cloud", ONLY_IN_CLOUD: "only_in_cloud" },
}));
vi.mock("firebase/remote-config", () => ({
  getRemoteConfig: (app: unknown) => { state.remote(app); return { settings: {}, defaultConfig: {} }; },
  fetchAndActivate: state.fetch,
  getValue: (config: { defaultConfig: Record<string, string> }, key: string) => ({ asString: () => config.defaultConfig[key] }),
}));
beforeEach(() => {
  vi.resetModules(); state.fetch.mockReset().mockResolvedValue(true); state.apps = []; state.ai.mockReset().mockReturnValue({}); state.appCheck.mockClear(); state.remote.mockClear();
  vi.stubGlobal("__DEV__", true); vi.stubGlobal("self", {});
  vi.stubEnv("EXPO_PUBLIC_APPCHECK_DEBUG", "true");
  vi.stubEnv("EXPO_PUBLIC_AI_FIREBASE_API_KEY", "public-free-key");
  vi.stubEnv("EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID", "wibez-ai-free");
  vi.stubEnv("EXPO_PUBLIC_AI_FIREBASE_APP_ID", "1:456:web:def");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("Firebase AI project isolation", () => {
  it("initializes the login app first, then routes AI and App Check only to the separate app", async () => {
    const firebase = await import("./firebase-ai.web");
    await firebase.initHybrid();
    const original = state.apps.find(app => app.name === "[DEFAULT]")!;
    const separate = state.apps.find(app => app.name === "wibez-ai-wibez-ai-free")!;
    expect(original.options.projectId).toBe(firebasePublicConfig.projectId);
    expect(separate.options.projectId).toBe("wibez-ai-free");
    expect(state.ai).toHaveBeenCalledWith(separate, expect.any(Object));
    expect(state.appCheck).toHaveBeenCalledWith(separate, expect.any(Object));
    expect(state.remote).toHaveBeenCalledWith(original);
    expect(firebase.currentAiProject()).toBe("wibez-ai-free");
    await firebase.initHybrid();
    expect(state.apps).toHaveLength(2);
    expect(state.ai).toHaveBeenCalledTimes(1);
  });
  it("does not silently initialize AI on the original project if a separate setting is missing", async () => {
    vi.stubEnv("EXPO_PUBLIC_AI_FIREBASE_APP_ID", "");
    const firebase = await import("./firebase-ai.web");
    await expect(firebase.initHybrid()).rejects.toThrow("incomplete");
    expect(state.ai).not.toHaveBeenCalled();
    expect(state.appCheck).not.toHaveBeenCalled();
  });
});

it("does not let unreachable Remote Config hold cloud initialization beyond five seconds", async () => {
  vi.useFakeTimers();
  state.fetch.mockReturnValue(new Promise(() => {}));
  const firebase = await import("./firebase-ai.web");
  let settled = false;
  void firebase.initHybrid().then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(5001);
  expect(settled).toBe(true);
});

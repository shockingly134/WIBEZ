import { describe, expect, it, vi } from "vitest";
import { checkCloudGemini } from "./provider-check";
import { DEFAULT_AI_CONFIG } from "./ai-config";
import { MODE } from "./router";

describe("cloud-only diagnostic", () => {
  it("forces only_in_cloud even when the sample could run on device", async () => {
    const generate = vi.fn().mockResolvedValue({ text: '{"line":"Come sing with us!"}', source: "in_cloud" });
    const result = await checkCloudGemini(generate, DEFAULT_AI_CONFIG, true);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.ONLY_IN_CLOUD, cloudModel: DEFAULT_AI_CONFIG.cloudModel }));
    expect(result).toMatchObject({ status: "ok", source: "in_cloud", route: { mode: MODE.ONLY_IN_CLOUD } });
  });
  it("fails if a provider reports an on-device answer", async () => {
    const generate = vi.fn().mockResolvedValue({ text: '{"line":"Hello"}', source: "on_device" });
    expect(await checkCloudGemini(generate, DEFAULT_AI_CONFIG, true)).toMatchObject({ status: "failed", error: expect.stringContaining("on_device") });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("preserves App Check errors without retrying or falling back", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("401 App Check token is invalid"));
    expect(await checkCloudGemini(generate, DEFAULT_AI_CONFIG, true)).toMatchObject({ status: "failed", error: "401 App Check token is invalid" });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not call a provider when offline or cloud is disabled", async () => {
    const generate = vi.fn();
    expect((await checkCloudGemini(generate, DEFAULT_AI_CONFIG, false)).status).toBe("failed");
    expect((await checkCloudGemini(generate, { ...DEFAULT_AI_CONFIG, cloudEnabled: false }, true)).status).toBe("failed");
    expect(generate).not.toHaveBeenCalled();
  });
  it("does not call malformed output a successful diagnostic", async () => {
    for (const text of ["not json", '{"line":4}']) {
      expect((await checkCloudGemini(vi.fn().mockResolvedValue({ text, source: "in_cloud" }), DEFAULT_AI_CONFIG, true)).status).toBe("failed");
    }
  });
});

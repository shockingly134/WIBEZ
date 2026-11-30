import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AI_CONFIG } from "./ai-config";
import { runChangeAdvice, startChangeAdvice, type ChangeAdviceApi, type ChangeAdviceInput } from "./change-check";
import type { LedgerEntry } from "./ledger";
import type { Generate, RunDeps } from "./run-task";

const sid = "00000000-0000-4000-8000-000000000001";
const claim = "00000000-0000-4000-8000-000000000002";
const request: ChangeAdviceInput = {
  suggestionId: sid, venue: "Change Court", activity: "badminton", window: null, headcount: 4,
  proposedWindow: null, proposedHeadcount: 9, note: "Zorb wants shuttlecocks",
};
const cloudAnswer = { verdict: "looks_possible", reason: "", citations: [] };
const deviceAnswer = { verdict: "concern", reason: "Nine is a lot for one court" };

function setup() {
  const api: ChangeAdviceApi = {
    changeCheckModelInput: vi.fn(async () => ({ suggestion_id: sid, claim, system: "server system", prompt: "server prompt", schema: {} })),
    submitChangeCheck: vi.fn(async () => ({})),
    failChangeCheck: vi.fn(async () => ({})),
    submitDeviceCheck: vi.fn(async () => ({})),
  };
  const ledger: LedgerEntry[] = [];
  const generate = vi.fn<Generate>(async ({ mode }) => mode === "only_on_device"
    ? { text: JSON.stringify(deviceAnswer), source: "on_device" }
    : { text: JSON.stringify(cloudAnswer), source: "in_cloud" });
  const deps: RunDeps = { generate, config: DEFAULT_AI_CONFIG, online: true, device: "available", record: (e) => ledger.push(e) };
  return { api, generate, deps, ledger };
}

describe("advice on a change request", () => {
  it("reads the note on the device first, then asks cloud AI with the server's prompt", async () => {
    const { api, generate, deps, ledger } = setup();
    await runChangeAdvice(api, request, deps);
    expect(generate.mock.calls.map((c) => c[0].mode)).toEqual(["only_on_device", "only_in_cloud"]);
    expect(generate.mock.calls[0]![0].prompt).toContain("Zorb");
    expect(api.submitDeviceCheck).toHaveBeenCalledWith(sid, deviceAnswer);
    expect(generate.mock.calls[1]![0]).toMatchObject({ system: "server system", prompt: "server prompt", cloudModel: DEFAULT_AI_CONFIG.reviewModel });
    expect(api.submitChangeCheck).toHaveBeenCalledWith(sid, { claim, raw: JSON.stringify(cloudAnswer), source: "in_cloud", model: DEFAULT_AI_CONFIG.reviewModel });
    expect(ledger[0]).toMatchObject({ task: "change_precheck", source: "on_device", fieldsSent: [] });
    expect(ledger[1]).toMatchObject({ task: "change_check", source: "in_cloud", fieldsSent: expect.arrayContaining(["change request note"]) });
  });

  it("goes straight to the cloud step without an on-device model, and still does if the device step fails", async () => {
    const none = setup();
    none.deps.device = "unavailable";
    await runChangeAdvice(none.api, request, none.deps);
    expect(none.api.submitDeviceCheck).not.toHaveBeenCalled();
    expect(none.api.submitChangeCheck).toHaveBeenCalled();
    expect(none.ledger.map((e) => e.task)).toEqual(["change_check"]);

    const broken = setup();
    broken.api.submitDeviceCheck = vi.fn(async () => { throw new Error("409"); });
    await runChangeAdvice(broken.api, request, broken.deps);
    expect(broken.api.submitChangeCheck).toHaveBeenCalled();
  });

  it.each(["offline", "cloud_off"] as const)("reports %s with the claim and never uses the device for the cloud step", async (code) => {
    const { api, generate, deps } = setup();
    deps.device = "unavailable";
    if (code === "offline") deps.online = false; else deps.config = { ...deps.config, cloudEnabled: false };
    await runChangeAdvice(api, request, deps);
    expect(generate).not.toHaveBeenCalled();
    expect(api.failChangeCheck).toHaveBeenCalledWith(sid, { claim, code });
  });

  it("never throws: a refused or failing step leaves the request with the admin", async () => {
    const { api, deps, generate } = setup();
    api.changeCheckModelInput = vi.fn(async () => { throw new Error("change_check_unavailable"); });
    await expect(runChangeAdvice(api, request, deps)).resolves.toBeUndefined();
    expect(api.submitChangeCheck).not.toHaveBeenCalled();

    const next = setup();
    next.deps.generate = async () => { throw new Error("provider down"); };
    next.api.failChangeCheck = vi.fn(async () => { throw new Error("409"); });
    await expect(runChangeAdvice(next.api, request, next.deps)).resolves.toBeUndefined();
    expect(next.api.failChangeCheck).toHaveBeenCalledWith(sid, { claim, code: "model_error" });
    expect(generate).toBeDefined();
  });
});

describe("starting advice after a request is sent", () => {
  it("does nothing when the server says W is off", async () => {
    const { api, deps } = setup();
    const load = vi.fn(async () => deps);
    await startChangeAdvice(api, false, request, { hybridSupported: true, load });
    expect(load).not.toHaveBeenCalled();
    expect(api.failChangeCheck).not.toHaveBeenCalled();
  });

  it("tells the server on a phone app, where hybrid AI does not run", async () => {
    const { api, deps } = setup();
    await startChangeAdvice(api, true, request, { hybridSupported: false, load: async () => deps });
    expect(api.failChangeCheck).toHaveBeenCalledWith(sid, { code: "unsupported" });
    expect(api.changeCheckModelInput).not.toHaveBeenCalled();
  });

  it("swallows a failure to start", async () => {
    const { api } = setup();
    await expect(startChangeAdvice(api, true, request, { hybridSupported: true, load: async () => { throw new Error("no firebase"); } })).resolves.toBeUndefined();
  });
});

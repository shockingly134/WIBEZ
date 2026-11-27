import { CHAT_BRIEF_RESPONSE_SCHEMA, ChatBriefModelOutputSchema, FIT_VERDICT_RESPONSE_SCHEMA, FitVerdictModelOutputSchema } from "@wibez/core";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AI_CONFIG } from "./ai-config";
import { ledgerTotals, type LedgerEntry } from "./ledger";
import { MODE, TASK_MODE } from "./router";
import { runTask, type Generate, type RunDeps, type TaskSpec } from "./run-task";

const brief = { activity_phrase: "karaoke", day_phrases: ["sat"], headcount_phrase: "5 of us", budget_phrase: "$30 each", description: "chill night" };
const verdict = { verdict: "clash", reason: "Seafood only", evidence_quote: "seafood" };

const draftSpec: TaskSpec<unknown> = {
  task: "draft_from_chat", system: "s", prompt: "Ali: can lah sat ok but i broke",
  schema: CHAT_BRIEF_RESPONSE_SCHEMA, parse: ChatBriefModelOutputSchema, fieldsSent: ["chat"],
};
const fitSpec: TaskSpec<unknown> = {
  task: "fit_check", system: "s", prompt: "note: no seafood", schema: FIT_VERDICT_RESPONSE_SCHEMA, parse: FitVerdictModelOutputSchema, fieldsSent: ["note"],
};
const composeSpec: TaskSpec<unknown> = { ...draftSpec, task: "compose_options", fieldsSent: ["plan fields", "search results"] };

function deps(generate: Generate, over: Partial<RunDeps> = {}) {
  const ledger: LedgerEntry[] = [];
  return { ledger, deps: { generate, config: DEFAULT_AI_CONFIG, online: true, device: "available" as const, record: (e: LedgerEntry) => ledger.push(e), ...over } };
}

describe("runTask", () => {
  it("runs Draft from chat on the device and records nothing sent", async () => {
    const gen = vi.fn<Generate>(async () => ({ text: JSON.stringify(brief), source: "on_device" }));
    const { deps: d, ledger } = deps(gen);
    const r = await runTask(draftSpec, d);
    expect(r).toMatchObject({ status: "ok", source: "on_device", value: brief });
    expect(gen).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.ONLY_ON_DEVICE }));
    expect(ledger[0]).toMatchObject({ source: "on_device", fieldsSent: [], charsSent: 0 });
  });

  it("never calls any model for a private task when the device has no model", async () => {
    const gen = vi.fn<Generate>();
    const { deps: d, ledger } = deps(gen, { device: "unavailable" });
    const r = await runTask(fitSpec, d);
    expect(r).toMatchObject({ status: "fallback", route: { kind: "manual" } });
    expect(gen).not.toHaveBeenCalled();
    expect(ledger[0]).toMatchObject({ source: null, charsSent: 0 });
  });

  it("discards a private answer that reports it ran in the cloud", async () => {
    const gen = vi.fn<Generate>(async () => ({ text: JSON.stringify(verdict), source: "in_cloud" }));
    const { deps: d, ledger } = deps(gen);
    expect(await runTask(fitSpec, d)).toMatchObject({ status: "fallback", error: "boundary" });
    expect(ledger).toEqual([expect.objectContaining({ source: "in_cloud", fieldsSent: ["note"], charsSent: fitSpec.system.length + fitSpec.prompt.length })]);
  });

  it("retries a malformed device answer once on the device, then goes manual", async () => {
    const gen = vi.fn<Generate>(async () => ({ text: "{not json", source: "on_device" }));
    const { deps: d } = deps(gen);
    expect(await runTask(fitSpec, d)).toMatchObject({ status: "fallback", route: { kind: "manual" } });
    expect(gen).toHaveBeenCalledTimes(2);
    expect(gen.mock.calls.every(([c]) => c.mode === MODE.ONLY_ON_DEVICE)).toBe(true);
  });

  it("gives a public task one cloud try after two bad answers", async () => {
    const gen = vi.fn<Generate>()
      .mockResolvedValueOnce({ text: "{}", source: "on_device" })
      .mockResolvedValueOnce({ text: "{}", source: "on_device" })
      .mockResolvedValueOnce({ text: JSON.stringify(brief), source: "in_cloud" });
    const { deps: d, ledger } = deps(gen);
    const r = await runTask(composeSpec, d);
    expect(r).toMatchObject({ status: "ok", source: "in_cloud" });
    expect(gen.mock.calls[2]![0].mode).toBe(MODE.ONLY_IN_CLOUD);
    expect(ledger.at(-1)).toMatchObject({ fieldsSent: ["plan fields", "search results"], charsSent: composeSpec.system.length + composeSpec.prompt.length });
    expect(ledger).toHaveLength(3);
  });

  it("records both cloud attempts even when no answer is usable", async () => {
    const gen = vi.fn<Generate>(async () => ({ text: "{not json", source: "in_cloud" }));
    const { deps: d, ledger } = deps(gen);
    const spec = { ...composeSpec, task: "refine_options" as const };
    expect(await runTask(spec, d)).toMatchObject({ status: "fallback", error: "unusable_answer" });
    expect(gen).toHaveBeenCalledTimes(2);
    expect(ledger).toHaveLength(2);
    expect(ledger.every(e => e.source === "in_cloud" && e.fieldsSent.join() === "plan fields,search results")).toBe(true);
    expect(ledgerTotals(ledger)).toMatchObject({ inCloud: 2, manual: 0, unknown: 0, charsSent: 2 * (spec.system.length + spec.prompt.length) });
  });

  it("retains an earlier cloud exposure when a retry succeeds on device", async () => {
    const gen = vi.fn<Generate>()
      .mockResolvedValueOnce({ text: "{}", source: "in_cloud" })
      .mockResolvedValueOnce({ text: JSON.stringify(brief), source: "on_device" });
    const { deps: d, ledger } = deps(gen);
    expect(await runTask(composeSpec, d)).toMatchObject({ status: "ok", source: "on_device" });
    expect(ledger.map(e => e.source)).toEqual(["in_cloud", "on_device"]);
    expect(ledgerTotals(ledger)).toMatchObject({ inCloud: 1, onDevice: 1, manual: 0 });
  });

  it("marks a thrown cloud-capable call as unknown instead of claiming nothing was sent", async () => {
    const gen = vi.fn<Generate>(async () => { throw new Error("Response interrupted after request"); });
    const { deps: d, ledger } = deps(gen);
    expect(await runTask(composeSpec, d)).toMatchObject({ status: "fallback", error: "model_error" });
    expect(ledger).toEqual([expect.objectContaining({ source: "unknown", route: "model", cloudAttempted: true, fieldsSent: ["plan fields", "search results"], charsSent: composeSpec.system.length + composeSpec.prompt.length })]);
    expect(ledgerTotals(ledger)).toMatchObject({ unknown: 1, manual: 0, inCloud: 0 });
    expect(JSON.stringify(ledger)).not.toContain(composeSpec.prompt);
  });

  it("records a failed device-only attempt without possible cloud exposure", async () => {
    const gen = vi.fn<Generate>(async () => { throw new Error("Device stopped"); });
    const { deps: d, ledger } = deps(gen);
    expect(await runTask(fitSpec, d)).toMatchObject({ status: "fallback", error: "model_error" });
    expect(ledger).toEqual([expect.objectContaining({ source: "unknown", fieldsSent: [], charsSent: 0 })]);
    expect(ledger[0]?.cloudAttempted).not.toBe(true);
  });

  it("turns a model error into the manual path", async () => {
    const gen = vi.fn<Generate>(async () => { throw new Error("403 App Check"); });
    const { deps: d } = deps(gen);
    expect(await runTask(composeSpec, d)).toMatchObject({ status: "fallback", error: "model_error" });
  });

  it("pre-check moves a mis-routed private task back to the device and reports it", async () => {
    const saved = TASK_MODE.draft_from_chat;
    TASK_MODE.draft_from_chat = { mode: MODE.PREFER_IN_CLOUD, reason: "simulated bad edit" };
    try {
      const gen = vi.fn<Generate>(async () => ({ text: JSON.stringify(brief), source: "on_device" }));
      const onCorrection = vi.fn();
      const { deps: d } = deps(gen, { onCorrection });
      expect(await runTask(draftSpec, d)).toMatchObject({ status: "ok", source: "on_device" });
      expect(gen.mock.calls.every(([c]) => c.mode === MODE.ONLY_ON_DEVICE)).toBe(true);
      expect(onCorrection).toHaveBeenCalledWith({ task: "draft_from_chat", requested: MODE.PREFER_IN_CLOUD, used: MODE.ONLY_ON_DEVICE });
    } finally {
      TASK_MODE.draft_from_chat = saved;
    }
  });

  it("pre-check makes no call at all while the device model is still downloading", async () => {
    const gen = vi.fn<Generate>();
    const { deps: d, ledger } = deps(gen, { device: "downloading" });
    expect(await runTask(draftSpec, d)).toMatchObject({ status: "fallback", error: "not_ready" });
    expect(gen).not.toHaveBeenCalled();
    expect(ledger[0]).toMatchObject({ source: null, charsSent: 0 });
  });

  describe("cloud field check", () => {
    it("refuses a cloud call that would send a field not on the task's list, and sends nothing", async () => {
      const gen = vi.fn<Generate>();
      const { deps: d, ledger } = deps(gen);
      const leaky = { ...composeSpec, fieldsSent: ["plan fields", "chat"] };
      expect(await runTask(leaky, d)).toMatchObject({ status: "fallback", error: "field_blocked" });
      expect(gen).not.toHaveBeenCalled();
      expect(ledger[0]).toMatchObject({ source: null, charsSent: 0, fieldsSent: [] });
    });

    it("treats prefer_on_device as a possible cloud call, since Firebase may fall back to the cloud", async () => {
      const gen = vi.fn<Generate>(async () => ({ text: JSON.stringify({ line: "hi" }), source: "on_device" }));
      const { deps: d } = deps(gen);
      const note = { ...composeSpec, task: "share_note" as const, fieldsSent: ["option titles", "member names"] };
      expect(await runTask(note, d)).toMatchObject({ status: "fallback", error: "field_blocked" });
      expect(gen).not.toHaveBeenCalled();
    });

    it("does not apply on the device: a device-only task reads the chat and sends nothing", async () => {
      const gen = vi.fn<Generate>(async () => ({ text: JSON.stringify(brief), source: "on_device" }));
      const { deps: d } = deps(gen);
      expect(await runTask(draftSpec, d)).toMatchObject({ status: "ok" });
    });
  });
});

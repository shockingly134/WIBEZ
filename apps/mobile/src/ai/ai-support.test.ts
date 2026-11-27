import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AI_CONFIG, DEVICE_CHAR_BUDGET_MAX, DEVICE_CHAR_BUDGET_MIN, parseAiConfig } from "./ai-config";
import { appCheckDebugToken, appCheckDebugEnabled, devOnlyFlag } from "./dev-flags";
import { deviceModelStatus, normalizeAvailability } from "./device-model";
import { LEDGER_KEY, LEDGER_MAX, appendLedger, ledgerEntry, ledgerTotals, readLedger } from "./ledger";
import { MODE } from "./router";

describe("Remote Config parsing", () => {
  it("migrates retired model IDs from cached Remote Config", () => {
    expect(parseAiConfig({ cloudModel: "gemini-2.5-flash-lite", reviewModel: "gemini-2.5-flash" }))
      .toMatchObject({ cloudModel: "gemini-3.5-flash-lite", reviewModel: "gemini-3.8-flash" });
    expect(parseAiConfig({ reviewModel: "gemini-2.5-pro" }).reviewModel).toBe("gemini-3.8-flash");
  });
  it("keeps defaults when nothing was fetched", () => {
    expect(parseAiConfig({})).toEqual(DEFAULT_AI_CONFIG);
  });

  it("reads real values", () => {
    expect(parseAiConfig({ aiEnabled: "false", cloudEnabled: "FALSE", cloudModel: "gemini-3.8-flash", reviewModel: "gemini-4-hydrogen", deviceCharBudget: "9000", draftExamples: "1" }))
      .toEqual({ aiEnabled: false, cloudEnabled: false, cloudModel: "gemini-3.8-flash", reviewModel: "gemini-4-hydrogen", deviceCharBudget: 9000, draftExamples: 1 });
  });

  it("ignores typos and clamps the budget", () => {
    const c = parseAiConfig({ aiEnabled: "yes", cloudModel: "gpt-5; drop", deviceCharBudget: "999999" });
    expect(c.aiEnabled).toBe(true);
    expect(c.cloudModel).toBe(DEFAULT_AI_CONFIG.cloudModel);
    expect(c.deviceCharBudget).toBe(DEVICE_CHAR_BUDGET_MAX);
    expect(parseAiConfig({ deviceCharBudget: "5" }).deviceCharBudget).toBe(DEVICE_CHAR_BUDGET_MIN);
    expect(parseAiConfig({ deviceCharBudget: "" }).deviceCharBudget).toBe(DEFAULT_AI_CONFIG.deviceCharBudget);
  });

  it("clamps the Singlish example count to 0-3", () => {
    expect(parseAiConfig({ draftExamples: "0" }).draftExamples).toBe(0);
    expect(parseAiConfig({ draftExamples: "9" }).draftExamples).toBe(3);
    expect(parseAiConfig({ draftExamples: "-2" }).draftExamples).toBe(0);
    expect(parseAiConfig({ draftExamples: "lots" }).draftExamples).toBe(DEFAULT_AI_CONFIG.draftExamples);
  });
});

describe("dev-only flags (CLAUDE.md rule 11)", () => {
  it("never uses a local debug credential in production", () => {
    expect(appCheckDebugToken(false, "true", "private-local-token")).toBeUndefined();
    expect(appCheckDebugToken(true, "false", "private-local-token")).toBeUndefined();
    expect(appCheckDebugToken(true, "true", "private-local-token")).toBe("private-local-token");
    expect(appCheckDebugToken(true, "true", "")).toBe(true);
  });
  it("cannot be on in a production build, whatever the env says", () => {
    expect(devOnlyFlag(false, "true")).toBe(false);
    expect(appCheckDebugEnabled(false, "true")).toBe(false);
  });

  it("needs a dev build AND the exact flag", () => {
    // `undefined` falls back to the real env var; blank it so a developer's own .env cannot flip this test.
    vi.stubEnv("EXPO_PUBLIC_APPCHECK_DEBUG", "");
    expect(appCheckDebugEnabled(true, "true")).toBe(true);
    expect(appCheckDebugEnabled(true, "1")).toBe(false);
    expect(appCheckDebugEnabled(true, undefined)).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("device model status", () => {
  it("anything unexpected reads as unavailable", () => {
    expect(normalizeAvailability("available")).toBe("available");
    expect(normalizeAvailability("readily")).toBe("unavailable");
    expect(normalizeAvailability(undefined)).toBe("unavailable");
  });

  it("no Prompt API (other browsers, native) is unavailable", async () => {
    expect(await deviceModelStatus({})).toBe("unavailable");
  });

  it("asks Chrome and survives it throwing", async () => {
    expect(await deviceModelStatus({ LanguageModel: { availability: async () => "downloadable" } })).toBe("downloadable");
    expect(await deviceModelStatus({ LanguageModel: { availability: async () => { throw new Error("x"); } } })).toBe("unavailable");
  });
});

describe("the ledger", () => {
  const route = { kind: "model", mode: MODE.ONLY_ON_DEVICE, reason: "" } as const;
  const at = new Date("2026-11-21T10:00:00Z");

  it("records nothing as sent when the model ran on the device", () => {
    const e = ledgerEntry({ at, task: "draft_from_chat", route, source: "on_device", fieldsSent: ["chat"], promptChars: 4000 });
    expect(e.fieldsSent).toEqual([]);
    expect(e.charsSent).toBe(0);
  });

  it("records field names and size, never content, for the cloud", () => {
    const e = ledgerEntry({ at, task: "compose_options", route: { ...route, mode: MODE.PREFER_IN_CLOUD }, source: "in_cloud", fieldsSent: ["activity", "budget"], promptChars: 6000 });
    expect(e).toMatchObject({ fieldsSent: ["activity", "budget"], charsSent: 6000, mode: MODE.PREFER_IN_CLOUD });
    expect(Object.keys(e).sort()).toEqual(["at", "charsSent", "fieldsSent", "mode", "route", "source", "task"]);
  });

  it("totals by where things ran", () => {
    const d = ledgerEntry({ at, task: "fit_check", route, source: "on_device", fieldsSent: [], promptChars: 10 });
    const c = ledgerEntry({ at, task: "compose_options", route, source: "in_cloud", fieldsSent: ["dates"], promptChars: 50 });
    const m = ledgerEntry({ at, task: "fit_check", route: { kind: "manual", reason: "" }, source: null, fieldsSent: [], promptChars: 0 });
    expect(ledgerTotals([d, d, c, m])).toEqual({ total: 4, onDevice: 2, inCloud: 1, unknown: 0, manual: 1, charsSent: 50 });
  });

  it("stores in the browser, caps its length, and survives broken storage", () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const e = ledgerEntry({ at, task: "fit_check", route, source: "on_device", fieldsSent: [], promptChars: 1 });
    for (let i = 0; i < LEDGER_MAX + 5; i++) appendLedger(e, store);
    expect(readLedger(store)).toHaveLength(LEDGER_MAX);

    mem.set(LEDGER_KEY, "not json");
    expect(readLedger(store)).toEqual([]);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(() => appendLedger(e, broken)).not.toThrow();
    expect(readLedger(broken)).toEqual([]);
  });
});

describe("dev-only eval screen (CLAUDE.md rule 11)", () => {
  it("cannot ship: off in a production build even with the flag", () => {
    expect(devOnlyFlag(false, "true")).toBe(false);
    expect(devOnlyFlag(true, undefined)).toBe(false);
    expect(devOnlyFlag(true, "true")).toBe(true);
  });
});

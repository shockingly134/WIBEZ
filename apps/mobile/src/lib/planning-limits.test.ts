import { describe, expect, it, vi } from "vitest";
import { ApiClientError, type MemberPlanningConstraints } from "@wibez/core";
import {
  DEFAULT_LIMITS_FORM, PRIORITY_CHOICES, TRAVEL_PRESETS, centsToInput, describeLimitsError,
  formFromServer, isDirty, moneyToCents, planningLimitsEnabled, toPayload, travelOptions,
  type LimitsForm,
} from "./planning-limits";

const GROUP = "11111111-1111-4111-8111-111111111111";
const row = (over: Partial<MemberPlanningConstraints> = {}): MemberPlanningConstraints => ({
  group_id: GROUP, exists: true, halal_required: false, budget_limit_cents: null, budget_comfort_cents: null,
  has_car: false, home_station: null, travel_comfort_min: 30, weekday_late_ok: true, priority_factor: null,
  created_at: null, updated_at: null, ...over,
});
const form = (over: Partial<LimitsForm> = {}): LimitsForm => ({ ...DEFAULT_LIMITS_FORM, ...over });
const payload = (f: LimitsForm) => {
  const r = toPayload(f);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.payload;
};

describe("defaults", () => {
  it("match the server defaults for a member who has said nothing", () => {
    expect(formFromServer(row({ exists: false }))).toEqual(DEFAULT_LIMITS_FORM);
    expect(payload(DEFAULT_LIMITS_FORM)).toEqual({
      halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
      home_station: null, travel_comfort_min: 30, weekday_late_ok: true, priority_factor: null,
    });
  });
});

describe("round trip", () => {
  it("keeps every field", () => {
    const server = row({
      halal_required: true, budget_limit_cents: 3000, budget_comfort_cents: 1999, has_car: true,
      home_station: "Tampines", travel_comfort_min: 45, weekday_late_ok: false, priority_factor: "travel",
    });
    const f = formFromServer(server);
    expect(f).toEqual({
      halal: true, ceiling: "30", comfort: "19.99", travelMin: 45, lateOk: false, hasCar: true,
      station: "Tampines", priority: "travel",
    });
    expect(payload(f)).toEqual({
      halal_required: true, budget_limit_cents: 3000, budget_comfort_cents: 1999, has_car: true,
      home_station: "Tampines", travel_comfort_min: 45, weekday_late_ok: false, priority_factor: "travel",
    });
  });

  it.each(["budget", "travel", "time", "workload", null] as const)("round-trips priority %j", (p) => {
    expect(payload(formFromServer(row({ priority_factor: p }))).priority_factor).toBe(p);
  });

  it.each(TRAVEL_PRESETS)("round-trips %d minutes", (m) => {
    expect(payload(formFromServer(row({ travel_comfort_min: m }))).travel_comfort_min).toBe(m);
  });

  it("offers every priority the schema has plus no preference", () => {
    expect(PRIORITY_CHOICES.map((c) => c.value)).toEqual(["budget", "travel", "time", "workload", null]);
  });
});

describe("optional fields", () => {
  it("become null when empty or whitespace", () => {
    const p = payload(form({ ceiling: "  ", comfort: "", station: "   " }));
    expect(p.budget_limit_cents).toBeNull();
    expect(p.budget_comfort_cents).toBeNull();
    expect(p.home_station).toBeNull();
  });
  it("trims the station", () => {
    expect(payload(form({ station: "  EW12 " })).home_station).toBe("EW12");
  });
  it("treats blank money as no limit, never zero", () => {
    expect(moneyToCents("")).toBeNull();
    expect(moneyToCents("0")).toBe(0);
  });
});

describe("money", () => {
  it.each([["12.5", 1250], ["19.99", 1999], ["0.1", 10], ["15", 1500], [" 15 ", 1500], ["0", 0], ["12.50", 1250]])(
    "parses %j to exactly %d cents", (input, cents) => {
      expect(payload(form({ ceiling: input as string })).budget_limit_cents).toBe(cents);
    });
  it.each(["abc", "-5", "1.005", "1,5", "1e3", ".", "S$5"])("rejects %j", (input) => {
    const r = toPayload(form({ ceiling: input }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.ceiling).toBeTruthy();
  });
  it("rejects an amount above the API cap", () => {
    expect(toPayload(form({ ceiling: "10000.01" })).ok).toBe(false);
    expect(payload(form({ ceiling: "10000" })).budget_limit_cents).toBe(1_000_000);
  });
  it("formats cents back without floats", () => {
    expect(centsToInput(null)).toBe("");
    expect(centsToInput(1250)).toBe("12.50");
    expect(centsToInput(10)).toBe("0.10");
    expect(centsToInput(5)).toBe("0.05");
    expect(centsToInput(1500)).toBe("15");
    expect(centsToInput(0)).toBe("0");
  });
});

describe("comfort versus ceiling", () => {
  it("rejects comfort above the ceiling, against the comfort field", () => {
    const r = toPayload(form({ ceiling: "20", comfort: "25" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.comfort).toMatch(/can't be above/);
  });
  it("accepts equal, below, and either one alone", () => {
    expect(toPayload(form({ ceiling: "20", comfort: "20" })).ok).toBe(true);
    expect(toPayload(form({ ceiling: "20", comfort: "10" })).ok).toBe(true);
    expect(toPayload(form({ comfort: "50" })).ok).toBe(true);
    expect(toPayload(form({ ceiling: "5" })).ok).toBe(true);
  });
  it("compares cents, not text", () => {
    expect(toPayload(form({ ceiling: "9.99", comfort: "10" })).ok).toBe(false);
    expect(toPayload(form({ ceiling: "10", comfort: "9.99" })).ok).toBe(true);
  });
});

describe("station shape", () => {
  it.each(["Blk 123 Tampines St 11 #05-67", "S529123", "123456", "#05-67", "x".repeat(41), "!!"])(
    "rejects %j", (s) => {
      const r = toPayload(form({ station: s }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.station).toBe("Use a station code or area name, not an address");
    });
  it.each(["EW12", "Tampines", "Jurong East", "Dhoby Ghaut (NS24)", "Bukit Timah"])("accepts %j", (s) => {
    expect(payload(form({ station: s })).home_station).toBe(s);
  });
});

describe("travel", () => {
  it("rejects values the API rejects", () => {
    expect(toPayload(form({ travelMin: 4 })).ok).toBe(false);
    expect(toPayload(form({ travelMin: 181 })).ok).toBe(false);
  });
  it("keeps a stored non-preset value selectable", () => {
    expect(travelOptions(30)).toEqual([15, 20, 30, 45, 60]);
    expect(travelOptions(25)).toEqual([15, 20, 25, 30, 45, 60]);
  });
});

describe("isDirty", () => {
  const saved = formFromServer(row({ budget_limit_cents: 1250, home_station: "EW12" }));
  it("is false for an untouched or cosmetically changed form", () => {
    expect(isDirty(saved, saved)).toBe(false);
    expect(isDirty({ ...saved, ceiling: "12.5", station: " EW12 " }, saved)).toBe(false);
  });
  it.each<[string, Partial<LimitsForm>]>([
    ["halal", { halal: true }], ["ceiling", { ceiling: "13" }], ["comfort", { comfort: "1" }],
    ["travel", { travelMin: 45 }], ["late", { lateOk: false }], ["car", { hasCar: true }],
    ["station", { station: "EW13" }], ["priority", { priority: "time" }],
  ])("is true when %s changes", (_n, change) => {
    expect(isDirty({ ...saved, ...change }, saved)).toBe(true);
  });
});

describe("describeLimitsError", () => {
  const err = (code: string, message = "server words") => new ApiClientError(400, code, message);
  it("maps the disabled flag", () => {
    expect(describeLimitsError(err("planning_limits_closed")).kind).toBe("disabled");
  });
  it("maps comfort above limit to the field", () => {
    expect(describeLimitsError(err("budget_comfort_above_limit")).kind).toBe("comfort");
  });
  it.each(["not_a_member", "group_archived", "group_not_found"])("gives %s a plain message", (code) => {
    const p = describeLimitsError(err(code));
    expect(p.kind).toBe("message");
    expect(p.message).not.toBe("server words");
  });
  it("falls back to the server message, then to a generic one", () => {
    expect(describeLimitsError(err("other")).message).toBe("server words");
    expect(describeLimitsError("boom").message).toMatch(/Try again/);
  });
});

describe("planningLimitsEnabled", () => {
  it("is on only for exactly \"true\"", () => {
    // `undefined` falls back to the real env var; blank it so a developer's own .env cannot flip this test.
    vi.stubEnv("EXPO_PUBLIC_PLANNING_LIMITS_ENABLED", "");
    expect(planningLimitsEnabled("true")).toBe(true);
    for (const v of [undefined, "", "false", "1", "TRUE", "yes"]) expect(planningLimitsEnabled(v as string | undefined)).toBe(false);
    vi.unstubAllEnvs();
  });
});

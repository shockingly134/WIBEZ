import { describe, expect, it } from "vitest";
import { overlapsPlanWindow, PlanClashQuerySchema } from "./plan-clashes";

describe("private clash time rules", () => {
  it("pads by 30 minutes once and excludes touching edges", () => {
    const proposed = { start: 3_600_000, end: 7_200_000 };
    expect(overlapsPlanWindow(proposed, { start: 9_000_000, end: 10_000_000 })).toBe(false);
    expect(overlapsPlanWindow(proposed, { start: 8_999_999, end: 10_000_000 })).toBe(true);
    expect(overlapsPlanWindow(proposed, { start: 0, end: 1_800_000 })).toBe(false);
    expect(overlapsPlanWindow(proposed, { start: 0, end: 1_800_001 })).toBe(true);
  });
  it("accepts an offset-aware start without an end, and rejects another user's identity", () => {
    expect(PlanClashQuerySchema.safeParse({ start: "2099-03-20T18:00:00+08:00" }).success).toBe(true);
    expect(PlanClashQuerySchema.safeParse({ start: "2099-03-20T18:00:00" }).success).toBe(false);
    expect(PlanClashQuerySchema.safeParse({ start: "2099-03-20T10:00:00Z", user_id: "someone" }).success).toBe(false);
  });
});

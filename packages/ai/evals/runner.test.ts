import { describe, expect, it } from "vitest";
import { EVALUATION_CASES } from "./cases";
import { runEvaluation } from "./runner";

describe("synthetic AI evaluation harness", () => {
  it("covers the required failure categories", () => {
    expect(new Set(EVALUATION_CASES.map((item) => item.category))).toEqual(new Set([
      "ambiguity", "constraint", "evidence", "injection", "reliability",
    ]));
  });

  it("reports sample size and signal failures without inventing metrics", async () => {
    const report = await runEvaluation((testCase) => ({
      status: testCase.expectedStatus,
      text: testCase.expectedSignals.join(" "),
    }));
    expect(report.sampleSize).toBe(EVALUATION_CASES.length);
    expect(report.passed).toBe(EVALUATION_CASES.length);
    expect(report.validOutputRate).toBe(1);
  });
});

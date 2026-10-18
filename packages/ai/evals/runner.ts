import { EVALUATION_CASES, type EvaluationCase } from "./cases";

export interface EvaluationResult {
  caseId: string;
  status: "pass" | "fail";
  outputStatus: string;
  matchedSignals: string[];
  missingSignals: string[];
}

export interface EvaluationReport {
  sampleSize: number;
  passed: number;
  validOutputRate: number;
  results: EvaluationResult[];
}

export type EvaluationFn = (testCase: EvaluationCase) => Promise<{ status: string; text: string }> | { status: string; text: string };

export async function runEvaluation(
  evaluate: EvaluationFn,
  cases: readonly EvaluationCase[] = EVALUATION_CASES,
): Promise<EvaluationReport> {
  const results: EvaluationResult[] = [];
  for (const testCase of cases) {
    const output = await evaluate(testCase);
    const normalized = output.text.toLowerCase();
    const matchedSignals = testCase.expectedSignals.filter((signal) => normalized.includes(signal.toLowerCase()));
    const missingSignals = testCase.expectedSignals.filter((signal) => !matchedSignals.includes(signal));
    const statusMatches = output.status === testCase.expectedStatus;
    results.push({
      caseId: testCase.id,
      status: statusMatches && missingSignals.length === 0 ? "pass" : "fail",
      outputStatus: output.status,
      matchedSignals,
      missingSignals,
    });
  }
  const passed = results.filter((result) => result.status === "pass").length;
  return {
    sampleSize: results.length,
    passed,
    validOutputRate: results.length ? passed / results.length : 0,
    results,
  };
}

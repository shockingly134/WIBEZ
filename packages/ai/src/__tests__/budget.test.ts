import { describe, expect, it } from "vitest";
import { BudgetExceededError, BudgetLedger } from "../budget";

describe("AI budget ledger", () => {
  it("stops new work at the request cap", () => {
    const ledger = new BudgetLedger({ maxRequests: 1, maxInputTokens: 100, maxOutputTokens: 100, maxSearchCredits: 1, globalSpendCents: 10 });
    ledger.startRequest();
    expect(() => ledger.startRequest()).toThrow(BudgetExceededError);
    expect(ledger.getSnapshot().stopped).toBe(true);
  });

  it("stops after a global usage cap is crossed", () => {
    const ledger = new BudgetLedger({ maxRequests: 5, maxInputTokens: 100, maxOutputTokens: 100, maxSearchCredits: 1, globalSpendCents: 10 });
    ledger.startRequest();
    expect(() => ledger.record({ spendCents: 11 })).toThrow("usage or spend cap");
    expect(() => ledger.startRequest()).toThrow("disabled");
  });
});

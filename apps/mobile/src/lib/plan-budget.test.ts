import { describe, expect, it } from "vitest";
import { parseBudgetCents } from "./plan-budget";

describe("parseBudgetCents", () => {
  it.each([
    ["12.5", 1250],
    ["12.50", 1250],
    ["0.1", 10],
    ["19.99", 1999],
    ["15", 1500],
    [" 15 ", 1500],
  ])("parses %j exactly", (input, cents) => {
    expect(parseBudgetCents(input)).toBe(cents);
  });

  it("treats a blank field as no budget", () => {
    expect(parseBudgetCents("")).toBe(0);
    expect(parseBudgetCents("   ")).toBe(0);
  });

  it.each(["abc", "-5", "-0.50", "1.005", "1,5", "1e3", "."])(
    "rejects %j instead of guessing",
    (input) => {
      expect(parseBudgetCents(input)).toBeNull();
    },
  );
});

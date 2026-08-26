import { describe, it, expect } from "vitest";
import { isAdult, ageInYears, MINIMUM_AGE } from "../age";

const NOW = new Date("2026-08-25T00:00:00Z");

describe("isAdult", () => {
  it("accepts someone who turned 18 today", () => {
    expect(isAdult("2008-08-25", NOW)).toBe(true);
  });

  it("rejects someone who turns 18 tomorrow", () => {
    expect(isAdult("2008-08-26", NOW)).toBe(false);
  });

  it("rejects a 17-year-old", () => {
    expect(isAdult("2009-01-01", NOW)).toBe(false);
  });

  it("accepts a comfortably older adult", () => {
    expect(isAdult("1990-03-14", NOW)).toBe(true);
  });

  it("handles a 29 February birthday without an off-by-one", () => {
    expect(ageInYears("2008-02-29", new Date("2026-02-28T00:00:00Z"))).toBe(17);
    expect(ageInYears("2008-02-29", new Date("2026-03-01T00:00:00Z"))).toBe(18);
  });

  it("rejects a malformed date rather than guessing", () => {
    for (const bad of ["", "not-a-date", "2008-8-25", "25-08-2008", "2008-02-31"]) {
      expect(isAdult(bad, NOW)).toBe(false);
    }
  });

  it("rejects a future date of birth", () => {
    expect(isAdult("2030-01-01", NOW)).toBe(false);
  });

  it("holds the minimum at 18", () => {
    expect(MINIMUM_AGE).toBe(18);
  });
});

import { describe, expect, it } from "vitest";
import { parseDecimalCents } from "./money-input";
describe("money input preserves meaning", () => {
  it.each([["10",1000],["10.5",1050],["10.05",1005],["0",0],[" 2.50 ",250]])("parses %s exactly", (input, expected) => expect(parseDecimalCents(input as string)).toBe(expected));
  it.each(["-10","1.2.3","1e3","10,00","0.001","$10","", "NaN", "99999999999999999999"])("rejects %s instead of changing its amount", input => expect(parseDecimalCents(input)).toBeNull());
  it("permits an explicit negative adjustment only", () => { expect(parseDecimalCents("-1.05",true)).toBe(-105); expect(parseDecimalCents("-1.05")).toBeNull(); });
});

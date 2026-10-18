/** Amount input is converted to cents without floating point arithmetic. */
export function walletAmountCents(input: string): number | null {
  const value = input.trim();
  if (!/^(?:\d{1,6}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

/** Keep each group's receivables and debts separate; never cancel across groups. */
export function walletTotals(balances: readonly { you: number }[]) {
  return balances.reduce(
    (totals, balance) => ({
      owed: totals.owed + Math.max(0, balance.you),
      owing: totals.owing + Math.max(0, -balance.you),
    }),
    { owed: 0, owing: 0 },
  );
}

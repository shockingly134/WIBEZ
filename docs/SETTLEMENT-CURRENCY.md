# Payments in another currency

## Reference evidence

Reviewed 22 October 2026, using Splitwise's public help pages. These are documented observations, not a decompilation or an authenticated runtime inspection. No REA runtime tools were connected or used.

- [Multiple currencies](https://kb.splitwise.com/balances-and-expenses/how-can-i-manage-a-friendship-or-group-with-multiple-currencies): payment currency is selectable; changing the label alone does not convert the value. Pro's group-wide conversion is a separate operation.
- [Conversion rates](https://kb.splitwise.com/pro/how-are-exchange-rates-calculated-for-currency-conversion): conversion uses the rate when requested; bank fees and retail rates may differ.
- [Sending money](https://kb.splitwise.com/payment-integrations/how-do-i-send-money-to-someone-on-splitwise): supported transfer integrations have currency limitations, while payments made elsewhere can be recorded.

## WIBEZ implementation decisions

WIBEZ keeps its Singapore SGD ledger. This feature records foreign-currency cash/external transfers; it does not perform bank transfers or rewrite past group expenses. PayNow remains SGD-only.

1. Open Wallet → Settle up → choose a group/member and a balance.
2. Select the currency and Singapore payment date. Get the dated published reference rate.
3. Review the suggested foreign amount, or enter the amount actually paid. Review its exact SGD equivalent and any rounding difference against the selected balance.
4. After paying outside WIBEZ, record cash or an external transfer. The recipient sees the original amount, currency, dated rate, source and SGD value before confirming.
5. Pending/disputed claims do not reduce balances. Only recipient confirmation applies the locked SGD amount. Confirmed/cancelled states retain existing terminal protections.

Rates reuse WIBEZ's Frankfurter daily published reference provider, rather than Splitwise's Open Exchange Rates source. Publication date can precede the payment date, for example on non-publication days; both are shown. This is not an executable bank quote. Rate text is rounded to six decimal places; calculations use the full stored rational.

`SettlementCreateSchema` lives in core. The API loads the trusted rate, checks currency/date, computes SGD with BigInt and rejects mismatches and foreign PayNow. Integer ISO minor units support zero-digit JPY/KRW/VND and three-digit KWD/BHD. A fresh payment intent freezes the payload; retries reuse the same key and cannot silently switch currency or method.

Migration `0024_settlement_currency` adds `settlements.foreign_payment`, a JSON snapshot of currency, original minor units, payment date, publication date, numerator, denominator, precision, source and rate ID. The monetary guard makes the snapshot immutable, and a database constraint checks its conversion against SGD cents. Saved history and idempotent retries do not depend on a mutable rate cache. Existing SGD settlements remain valid with null metadata.

The original amount and rate appear in recipient confirmation, payer/recipient Wallet activity and the recording confirmation screen. Hidden wallet amounts also hide conversion amounts. The rest of the ledger and AI balance context continue to use SGD.

## Deployment

Apply `pnpm db:migrate` before deploying the API and client. The migration was applied to the local app database and separate test database; remote/Railway databases were not changed. No new provider key is required for the existing published-rate endpoint.

## Verification

Fourteen FX integration tests pass in an isolated local database: exact and rounded conversion, JPY/KWD precision, legacy SGD, tampered amounts/rates/dates, foreign PayNow rejection, idempotency conflicts, concurrent retries, recipient authorization, pending/confirmation balances, terminal cancellation, immutable snapshots and rate-cache changes. Existing settlement/expense/PayNow suites also passed. Thirteen core arithmetic/wallet tests passed. API, DB and mobile typechecks, changed mobile lint and web/iOS/Android exports passed. Browser preview loaded a published USD reference rate through the API and displayed original amount plus SGD equivalent; no real payment or application ledger claim was submitted during browser testing.

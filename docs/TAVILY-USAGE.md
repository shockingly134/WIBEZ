# Tavily usage guard

`TAVILY_MONTHLY_CREDIT_LIMIT` defaults to **100 credits** per API key per UTC calendar month. Set it to a non-negative integer; **0 blocks requests**. Malformed settings fail closed. This is an app budget, not a claim about the account's plan or remaining balance.

All search, booking extraction, and development diagnostic calls reserve credits atomically in Postgres before dispatch. Basic search reserves 1 credit; basic extraction reserves `ceil(URL count / 5)`. Requests that fail or time out retain their reservations because the remote service may already have processed them. These conservative reservations can exceed actual billing. No query, URL, API key, or provider response is stored in the counter; only a SHA-256 key fingerprint, UTC month, credit total and request count.

Authenticated admins can inspect `GET /admin/usage/tavily` for reserved credits, remaining app budget and request count. Over-budget requests fail before contacting Tavily. Database errors also prevent dispatch. Changing the configured cap takes effect on the next request. Monthly rollover uses the database clock and retains old rows.

Apply migrations before starting updated API/worker processes (`pnpm db:migrate`). All workers must share the same database and budget setting. Local databases do **not** aggregate one another; external calls, earlier usage and other API keys are excluded. Use a dedicated key with a provider-side limit where available, check Tavily's dashboard, and choose an app cap below the account's remaining allowance. Do not raise the cap merely to get a demo working without checking the dashboard.

Pricing basis: https://docs.tavily.com/documentation/api-credits — basic search costs one credit; basic extraction costs one credit per five successful extractions. We reserve the upper bound before calling, without refunds.

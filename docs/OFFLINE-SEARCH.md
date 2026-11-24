# Offline search development

Set `SEARCH_FIXTURES_ENABLED=true` in your ignored root `.env`, with `NODE_ENV=development` and `ALLOW_DEV_AUTH=true`, then restart API and worker (`./dev stop`, `./dev`). Turn it off and restart to return to Tavily. Missing provider credentials never silently enable fixtures.

Planning searches, booking page extraction and the local provider diagnostic then use deterministic invented examples on `example.com`. No Tavily network request or credit reservation is made. Fixture titles/content explicitly say DEMO, and audits/diagnostic metadata identify `fixture_search` or `fixture_extract`. No fixture is substituted in production, even with the flag enabled. Extract only returns known fixture pages, never a real URL dressed up as fixture evidence.

This mode replaces **backend search and extraction only**. It does not bypass browser Firebase AI, App Check, permissions, validation or publication rules. Do not click a cloud generation button expecting it to be offline. Full planning and booking flows can be verified without Gemini by running their mocked-provider integration tests:

```
node scripts/test.mjs --api src/__tests__/search-fixtures.test.ts src/__tests__/plan-suggestions.test.ts src/__tests__/booking-review.test.ts src/__tests__/tavily-usage.test.ts
```

Those suites submit synthetic model outputs through the normal server gates. They do not demonstrate a working live cloud integration. Use a disposable local group for manual fixtures: turning the flag off does not erase already-saved demo suggestions. Never use fixture details for real bookings.

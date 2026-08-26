# Progress Log

Updated by the daily 8pm task. One line per day: what got done, what's blocked.

| Day | Date | Planned | Actually done | Blocked on |
|---|---|---|---|---|
| 0 | 2026-08-24 | Plan and docs | Product, architecture, roadmap, prompts and 30-day plan written | — |
| 1 | 2026-08-25 | Replan, then Sprint 0 | Docs replanned to 5 sprints. Sprint 0 built: v1 leftovers deleted, 30-table schema + migrations, 13-status Postgres state machine, `priority.ts`, seed script, API foundations. 85 tests green | Neon, Firebase, Stripe accounts not yet created — running on local Postgres |
| 2 | 2026-08-26 | Sprints 1 and 2, server side | Groups, invites, requests, votes and the whole `/admin` console built and wired end to end: 182 tests green, the console renders real seeded data in a browser, the quote form computes real totals through to the database | Firestore chat, FCM and the mobile UI still blocked on a Firebase project |
| 3 | 2026-08-26 | Sprints 5 and 6, plus the mobile app | Wibez meter, attendance, feed, safety, profile and deletion, quote/window expiry cron, CI. Then the whole Expo app against the real API — groups, requests, feed, discover, profile. 274 tests | Firestore chat, FCM, payments and the AI host still need external accounts |

---

## Code reality as of end of Day 3 (2026-08-26)

Everything that does not need an external account is built. What is left is
gated on Firebase, Anthropic and Stripe.

| Area | State |
|---|---|
| `packages/db` | 30 tables · migrations · 13-status machine over 37 legal moves · `priority-store.ts` and `wibez-store.ts` shared with the API · seed with real attendance history behind every meter |
| `packages/core` | `priority.ts` · `wibez.ts` · `age.ts` · `receipt.ts` (invented-figure gate) · `dev-auth.ts` (one shared ship-guard) · `client.ts` (typed client for both apps) · `node.ts` subpath for Node-only helpers |
| `apps/api` | Auth and registration · groups · invites · requests and votes · the console · attendance · report and block · profile, export and deletion · feed · expiry and priority cron · CORS |
| `apps/web` | `/join/[token]` · server-rendered `/feed` and `/feed/[id]` with OpenGraph · the whole `/admin` console on live data, including the quote builder |
| `apps/mobile` | Four tabs on real data: groups list and detail, create group, request composer, request detail with voting and quote acceptance, members, group settings, feed and post detail, post composer, discover, profile with the meter, settings, dev account switcher |
| `packages/ai` | Still a version const — needs `ANTHROPIC_API_KEY` |
| CI | `.github/workflows/ci.yml` — Postgres service, migrate, typecheck, test, seed, build |

**Bug hunt, six passes:** 25 defects found and fixed — repeated actions raising
state-machine errors, blocks unenforced on every route reachable by post id, a
report able to stall any group's queue, quote and booking rows surviving a failed
transition, two live quotes at once, check-then-act on the invite cap and event
capacity, malformed input answering 500, and whitespace-only names. All 25 have a
named regression test in `apps/api/src/__tests__/regressions.test.ts`.

**Known gap:** the RLS policies are correct but nothing relies on them — the API
connects as the tables' owner and authorises in application code. Closing it is
Sprint 6 hardening; `apps/api/src/db.ts` records exactly what it needs.

**Blocked on accounts:** Firestore chat and FCM (Firebase) · the AI host (Anthropic) ·
payments and receipts delivery (Stripe) · TestFlight (Apple).

**Test counts:** core 77 · db 28 · api 205 = **310**. `pnpm typecheck` 7/7,
`pnpm build` clean across web and mobile.

**Verified by hand:** the console works end to end in a browser, and the Expo app
runs against the real API (via `expo start --web`) through groups, the queue, the
feed, discover and the profile meter. The iOS simulator was not used — this Mac
has command-line tools but no full Xcode install.

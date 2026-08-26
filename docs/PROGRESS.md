# Progress Log

Updated by the daily 8pm task. One line per day: what got done, what's blocked.

| Day | Date | Planned | Actually done | Blocked on |
|---|---|---|---|---|
| 0 | 2026-08-24 | Plan and docs | Product, architecture, roadmap, prompts and 30-day plan written | — |
| 1 | 2026-08-25 | Replan, then Sprint 0 | Docs replanned to 5 sprints. Sprint 0 built: v1 leftovers deleted, 30-table schema + migrations, 13-status Postgres state machine, `priority.ts`, seed script, API foundations. 85 tests green | Neon, Firebase, Stripe accounts not yet created — running on local Postgres |
| 2 | 2026-08-26 | Sprints 1 and 2, server side | Groups, invites, requests, votes and the whole `/admin` console built and wired end to end: 182 tests green, the console renders real seeded data in a browser, the quote form computes real totals through to the database | Firestore chat, FCM and the mobile UI still blocked on a Firebase project |

---

## Code reality as of end of Day 2 (2026-08-26)

Sprints 0–2 are done on the server side. What remains in Sprint 1 is the parts that
need a real Firebase project; Sprint 3 (the AI host) needs an Anthropic key.

| Area | State |
|---|---|
| `packages/db` | 30 tables · 2 migrations · `transition_request()` over 37 legal moves across 13 statuses · guard trigger · receipt-immutability trigger · RLS · `priority-store.ts` shared by the API and the seed |
| `packages/core` | `priority.ts` · `age.ts` (18+) · `receipt.ts` (the invented-figure gate) · `client.ts` (typed API client) · `env-file.ts` · Zod schemas |
| `apps/api` | Auth + 18+ registration · groups · invites · requests and votes · the whole console (queue, detail, transitions, quotes, bookings, reports, priority cron) |
| `apps/web` | `/join/[token]` and the entire `/admin` console render live API data; transitions, quotes and report triage all work from the browser |
| `apps/mobile` | Still placeholder screens — needs the Firebase project |
| `packages/ai` | Still a version const — Sprint 3 |

**Verified end to end in a browser:** the console lists the real priority-ranked queue,
opens a request with its members, votes and viability checklist, moves it to
`under_review`, builds a quote whose totals the database computed
(S$84.00 + S$12.00 fee = S$96.00, S$16.00 a head), and triages a report.

**Test counts:** core 57 · db 28 · api 97 = **182**. `pnpm typecheck` 7/7. `next build` clean.

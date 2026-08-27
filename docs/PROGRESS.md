# Progress Log

Updated by the daily 8pm task. One line per day: what got done, what's blocked.

| Day | Date | Planned | Actually done | Blocked on |
|---|---|---|---|---|
| 0 | 2026-08-24 | Plan and docs | Product, architecture, roadmap, prompts and 30-day plan written | — |
| 1 | 2026-08-25 | Replan, then Sprint 0 | Docs replanned to 5 sprints. Sprint 0 built: v1 leftovers deleted, 30-table schema + migrations, 13-status Postgres state machine, `priority.ts`, seed script, API foundations. 85 tests green | Neon, Firebase, Stripe accounts not yet created — running on local Postgres |
| 2 | 2026-08-26 | Sprints 1 and 2, server side | Groups, invites, requests, votes and the whole `/admin` console built and wired end to end: 182 tests green, the console renders real seeded data in a browser, the quote form computes real totals through to the database | Firestore chat, FCM and the mobile UI still blocked on a Firebase project |
| 3 | 2026-08-26 | Sprints 5 and 6, plus the mobile app | Wibez meter, attendance, feed, safety, profile and deletion, quote/window expiry cron, CI. Then the whole Expo app against the real API — groups, requests, feed, discover, profile. 274 tests | Firestore chat, FCM, payments and the AI host still need external accounts |
| 4 | 2026-08-27 | Chat and a design pass | Group chat end to end behind a swappable transport, plus a full visual rebuild of the mobile app. 326 tests | Firestore, FCM, payments and the AI host still need external accounts |
| 5 | 2026-08-27 | Light theme, interactions, web stubs | Light palette across the app, message reactions, double-tap like, animated meter, plus the landing page and the receipts console. 333 tests | Firestore, FCM, payments and the AI host still need external accounts |

---

## Code reality as of end of Day 5 (2026-08-27)

| Area | State |
|---|---|
| `packages/core` | priority · wibez · age · receipt gate · dev-auth · text · chat contract with reactions · typed client |
| `packages/db` | 32 tables · 5 migrations · 13-status machine over 37 legal moves · shared priority and wibez stores |
| `apps/api` | auth · groups · invites · requests · console · attendance · safety · profile · feed · expiry cron · chat and reactions · receipts ledger |
| `apps/web` | Landing · `/join/[token]` · server-rendered feed with OpenGraph · the full `/admin` console including receipts |
| `apps/mobile` | **Light palette.** Chat with reactions, feed with double-tap like, animated meter, skeletons, haptics, staggered reveals |
| `packages/ai` | Still a version const — needs `ANTHROPIC_API_KEY` |

**Test counts:** core 77 · db 28 · api 228 = **333**. `pnpm typecheck` 7/7,
`pnpm build` clean.

**Deferred on purpose:** typing indicators wait for Firestore — presence is
natural in a snapshot listener and dishonest in a poll.

**Blocked on accounts:** Firestore and FCM (Firebase) · the AI host (Anthropic) ·
payments (Stripe) · TestFlight (Apple).

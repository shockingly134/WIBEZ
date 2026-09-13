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
| 6 | 2026-08-27 | Admin leverage and bulk rescore | Bundles, rebook, quote prefill, and a batched priority recompute that is three round trips instead of two per request. 354 tests | Firestore, FCM, payments and the AI host still need external accounts |
| 7 | 2026-08-27 | Commitment mechanics | Decide-for-the-group, visible non-response with nudges, streaks on the meter. 379 tests | Firestore, FCM, payments and the AI host still need external accounts |
| 8 | 2026-08-27 | Home screen, search, edit profile | The groups list became a real chat list with unread state, one search box across everything, an edit-profile screen, and older-message paging in chat. 397 tests | Firestore, FCM, payments and the AI host still need external accounts |
| 9 | 2026-08-27 | Lottie | Three hand-authored scenes with structural tests, behind a platform-split wrapper. 424 tests |  Firestore, FCM, payments and the AI host still need external accounts |
| 10 | 2026-08-27 | Matchmaking | Quiz, pool, batched runs, group formation, and every PRODUCT §8 gate enforced in code behind a flag that is off by default. 482 tests | Firestore, FCM, payments and the AI host still need external accounts |

---

## Code reality as of end of Day 10 (2026-08-27)

| Area | State |
|---|---|
| `packages/core` | priority · wibez with streaks · **matching** · age · receipt gate · dev-auth · text · chat contract · typed client |
| `packages/db` | 34 tables · 8 migrations · 13-status machine · bulk rescore in three round trips |
| `apps/api` | auth · groups · invites · requests · decide/pending/nudge · console · bundles · attendance · safety · profile · feed · expiry cron · chat · search · receipts · **matchmaking** |
| `apps/web` | Landing · `/join/[token]` · feed with OpenGraph · console with bundles, prefilled quotes, decided flag |
| `apps/mobile` | Light palette · home as a chat list · chat with reactions · feed · search · edit profile · streaks · Lottie · **quiz and pool** |
| `packages/ai` | Still a version const — needs `ANTHROPIC_API_KEY` |

**Test counts:** core 114 · db 32 · api 309 · mobile 27 = **482**. `pnpm typecheck`
7/7, `pnpm build` clean.

**Matchmaking is off.** `MATCHMAKING_ENABLED` is unset by default. Turning it on
still cannot bypass phone verification, the 18+ check, the four-person minimum,
the blocks constraint or the first-meet rules — those are checks, not prose.

**Blocked on accounts:** Firestore and FCM (Firebase) · the AI host (Anthropic) ·
payments (Stripe) · TestFlight (Apple).

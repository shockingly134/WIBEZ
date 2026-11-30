# Progress Log

> Historical August–September observations. Test counts, provider blockers and completion statements below are not current status. See the [documentation index](README.md), [architecture](ARCHITECTURE.md) and dated November handoffs for later evidence.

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
| 11 | 2026-09-14 | PayNow, chat parity, deeper matching | Real PayNow QR generated locally, replies/edit/delete/pin/mentions/typing in chat, a ten-question quiz and match explanations. 557 tests | Bank reconciliation, Firestore, FCM and the AI host still need external accounts |
| 12 | 2026-09-29 | Gate check before the beta | Audited Sprint 3 against source rather than this log: the AI host is still a three-line stub, so every Sprint 3 deliverable is NOT STARTED and the §5 host invariant is unenforceable. Six invariants audited — four pass, two are vacuous because the code they govern does not exist. Fixed the one real failure: the PayNow screen told the group "the booking is going ahead" on a captured payment, which is a promise before there is a booking. 765 tests | The AI host needs `ANTHROPIC_API_KEY`; receipts cannot be issued until it exists |

---

## Code reality as of end of Day 11 (2026-09-14)

| Area | State |
|---|---|
| `packages/core` | priority · wibez · **matching with explanations** · **paynow** · age · receipt gate · dev-auth · text · chat contract · typed client |
| `packages/db` | 36 tables · 9 migrations · 13-status machine · bulk rescore in three round trips |
| `apps/api` | auth · groups · invites · requests · console · bundles · attendance · safety · profile · feed · expiry cron · **chat with replies, edits, pins, mentions and typing** · search · receipts · matchmaking · **PayNow payments** |
| `apps/web` | Landing · `/join/[token]` · feed with OpenGraph · the console |
| `apps/mobile` | Light palette · home as a chat list · **full-featured chat** · feed · search · edit profile · streaks · Lottie · quiz and pool · **PayNow QR screen** |
| `packages/ai` | Still a version const — needs `ANTHROPIC_API_KEY` |

**Test counts:** core 208 · db 54 · api 463 · mobile 43 = **768**. `pnpm typecheck`
7/7, `pnpm lint` and `pnpm build` clean.

**Sprint 3 has not been started.** `packages/ai` is a version constant and an
`export *`. No agent loop, no tool set, no prompt, no evals. Two consequences
worth stating plainly, because this log previously implied otherwise: the host
invariant in ARCHITECTURE §5 governs code that does not exist, and receipts
cannot be issued at all — `packages/core/src/receipt.ts` holds a tested
verbatim-match gate that nothing calls, and there is no `INSERT INTO receipts`
anywhere outside the seed.

**Payments are real but not automatic.** The QR is a complete EMVCo payload that
any bank app will pay. Confirmation is a person matching the reference against a
statement, because PayNow tells this server nothing. A bank feed is the next
step and needs a corporate account.

**Blocked on accounts:** a bank feed for reconciliation · Firestore and FCM
(Firebase) · the AI host (Anthropic) · TestFlight (Apple).

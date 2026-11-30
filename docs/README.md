# WIBEZ documentation

Start with the [repository README](../README.md). These guides describe the Firebase hybrid planning implementation; dated audits and earlier product plans remain evidence of their own revision and date.

## Build and understand the current system

- [Firebase setup](FIREBASE-SETUP.md): project/app configuration, AI Logic, App Check, Remote Config and provider checks.
- [Local development](LOCAL-DEVELOPMENT.md): prerequisites, launcher, local accounts and isolated tests.
- [Architecture](ARCHITECTURE.md): clients, API/Postgres, hybrid generation sequence and trust boundaries.
- [Hybrid inference specification](hackathon/HYBRID-INFERENCE.md): task modes, routing, validation, fallbacks and ledger limits.
- [Product definition](PRODUCT.md): beta scope, unfinished work and deferred features.
- [Authentication](AUTHENTICATION.md) and [Firebase API identity](FIREBASE-API-AUTH.md): current WIBEZ sessions versus additive Bearer support.

## Follow a feature contract

- [Plan suggestions](PLAN-SUGGESTIONS.md): browser generation claims, source evidence, sharing and choosing.
- [Planning engine](PLANNING-ENGINE.md): deterministic ranking and attribution controls.
- [Plan lifecycle](PLAN-LIFECYCLE.md): plan stages and operations policies; check the implementation before treating a proposed policy as enabled.
- [Private constraints and clashes](PRIVATE-PLAN-CLASHES.md).
- [Wallet tools](WALLET-TOOLS.md), [payments](WALLET-PAYMENTS.md) and [settlement currencies](SETTLEMENT-CURRENCY.md).
- [Separate assistant and calendar](ASSISTANT-AND-CALENDAR.md): optional API-side integrations outside the Firebase hybrid model path.
- [Tavily accounting](TAVILY-USAGE.md) and [offline search fixtures](OFFLINE-SEARCH.md).

## Run, deploy and verify

- [Release deployment](RELEASE-DEPLOYMENT.md): Firebase Hosting and hosted API preparation/acceptance.
- [Railway deployment](RAILWAY-DEPLOYMENT.md): continuous-worker alternative.
- [Scheduled jobs](SCHEDULED-JOBS.md) and [notifications/jobs](NOTIFICATIONS-AND-JOBS.md).
- [Database runbook](runbooks/database.md): migrations, verification and upgrade precautions.
- [Judge testing](hackathon/JUDGE-TESTING.md), [video script](hackathon/VIDEO-SCRIPT.md) and [recording checklist](hackathon/video/RECORDING-CHECKLIST.md).

Configuration, mocked tests, actual inference and hosted acceptance are different evidence. A local hybrid ledger is not an all-service network/billing audit. No documentation change establishes live deployment or credentials.

## Dated evidence and historical plans

- [30 November judge UX handoff](hackathon/JUDGE-POLISH-2026-11-30.md).
- [28 November backend handoff](BACKEND-RELEASE-HANDOFF-2026-11-28.md).
- [27 November release audit](RELEASE-READINESS-2026-11-27.md), with linked auth, frontend and suggestions findings.
- [Hybrid blueprint](hackathon/HYBRID-INFERENCE-BLUEPRINT.md): rationale and future ideas; the specification above owns current task behavior.
- [Decision log](DECISIONS.md) and [ADRs](architecture/adr): historical decisions with their context.
- October [team plan](TEAM-HACKATHON-PLAN-CURRENT.md), [Nebius research](PLAN-HACKATHON-NEBIUS.md) and [groups/invites/chat plan](PLAN-GROUPS-INVITES-CHAT.md): historical, including superseded provider/auth/age assumptions.
- [Roadmap](ROADMAP.md), [progress log](PROGRESS.md) and [scaffold feature audit](FEATURE-AUDIT.md): historical snapshots, not current completion inventories.

When updating a current contract, cross-check its linked implementation and update the README/index if the entry point changes. Preserve dated observations in audits instead of rewriting them as current results.

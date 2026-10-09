# WIBEZ implementation update — 9 October 2026

## Scope and status

Work targets `/Users/shananth/LTA/WIBEZ`: the three selected areas are critical bugs, authentication, and groups/chat. This report describes the implementation and verification; it is not a claim that every app feature is finished or production deployed.

The [bug register](BUG-REGISTER.csv) now records **30 FIXED, 11 PARTIAL, 10 OPEN** findings. Original observations and evidence are preserved. New `resolution` and `verification` columns explain each current status. FIXED means the reported defect was addressed in this working tree with the evidence stated; it does not mean every device, provider or load scenario passed.

## Changes

### 1. Critical defects

- Private post detail and interactions enforce visibility; detail responses include the fields the UI needs and no longer crash the avatar renderer.
- Event conversion and expense correction commit atomically. Concurrent retries cannot create multiple groups or replacement expenses.
- Settlement confirm/cancel races have one winner. Confirmed/cancelled states are terminal; claims remain pending until the recipient confirms. Confirmed payments alone reduce balances and affect account-deletion debt checks.
- Settlement intents use short stable keys, with payer/payload validation on reuse. Expense revisions reject foreign-group requests; unexpected database errors do not expose internal details.
- Quote acceptance checks expiry under locks. Acceptance, expiry and requoting serialize request/quote updates together.
- Expense inputs reject malformed/negative amounts instead of changing their meaning. Explicit zero shares are handled correctly. Payment screens provide a visible refresh action.
- Mobile/web feed cards and event details reserve the host seat; feed/detail counts exclude people who are only interested. Event copy describes host-controlled conversion; missing lifecycle controls remain tracked.

### 2. Authentication

- Existing users sign in with email/password. Registration verifies email by OTP before collecting name/password. Recovery uses its own OTP purpose and can establish the first password for legacy code-only accounts.
- Passwords use salted scrypt hashes. Codes/tickets are purpose-bound, expire, reject replay and enforce concurrent request/guess limits. Reset revokes sessions and invalidates prior recovery proof.
- Beta date-of-birth collection and age enforcement are removed across relevant API, schemas and screens. Existing historical DOB values remain private and nullable.
- Mobile/web forms include labelled fields, password visibility controls, autofill/paste support and explicit errors. Signed-in web feed requests forward the session; delayed 401 responses from obsolete credentials cannot clear a newer identity. Real mail delivery still requires configured provider credentials and a verified sender.

### 3. Groups and chat

- Group creation is atomic. Repeated invitation acceptance consumes one use; block relationships prevent new joining contact.
- Owners can transfer ownership, promote/demote admins and remove members. Admin removal is limited by role. Transfer, removal and archive authorization use group locks; a former owner cannot archive after a concurrent handover.
- Production chat uses the authenticated PostgreSQL API. Polling runs about three seconds after the preceding request completes; this is not an instant push/subscription service. Historical `dev_*` table names remain for migration compatibility.
- Chat refreshes edits, deletes, reactions and pins; pages use stable timestamp/ID ordering. Loaded history is preserved/revalidated and reconnect fills gaps. Client nonces prevent duplicate sends.
- Deleted/blocked content is filtered from chat/history/previews/pins and direct actions. Group member controls expose reporting and blocking with shared-group/debt explanations.
- Account/route changes clear chat state; delayed responses cannot repopulate the next account's messages or loaded-history cache.
- Archived groups remain discoverable for history and debts. Chat writes are guarded in the API/database; new plan/vote/content and expense routes have API guards. Existing debt settlement remains available.
- Mobile join routes preserve the invite destination through authentication. An owned HTTPS invite domain and real native handoff tests remain necessary.

## Verification evidence

**805 unique automated tests passed**, combining the full integration run and focused reruns without counting repeated tests twice:

| Suite | Unique passing tests |
| --- | ---: |
| API | 476 |
| Core | 230 |
| Database | 54 |
| Mobile | 45 |
| **Total** | **805** |

Key added coverage includes concurrent event conversion, expense correction, settlement transitions, idempotency collisions, quote races, OTP/password abuse controls, role authorization, invitation retries, blocked/deleted content, cursor ties, archive/handover races, delayed chat subscription responses, stale-credential 401 responses and interested-versus-joined event capacity. The mobile total includes two new transport isolation tests; most pre-existing mobile tests cover animations, not complete screen interactions.

- All seven workspace TypeScript checks passed during integration; affected mobile code was checked again after the review fixes.
- Next production build passed. Expo Android/iOS/web export passed with 31 routes. These are build/export checks, not native device execution.
- Browser checks passed for password login, web registration/recovery action switching, chat send/edit, a remote API edit appearing in the open chat, invalid `-10` amount input, zero-share validation, event detail rendering/host capacity, and authenticated web feed rendering after login. A signed-out mobile-web invite completed preview -> password sign-in -> preserved invite -> join -> the correct two-member chat/history. Regular-member management exposed Block/Report without owner/admin controls. Web feed capacity was also verified as two remaining spots for capacity three, including the host.
- Tests used disposable local databases with provider keys explicitly empty. Test success is not evidence of email deliverability, bank reconciliation, AI operation or deployed load capacity.
- Independent code review found two additional problems: stale chat state across account changes and archive authorization racing ownership transfer. Both were fixed and covered by the focused regressions above. Later integration checks also fixed the stale-401 identity race, signed-in web feed forwarding and capacity consistency across all four event surfaces.

## Remaining work

**Partially addressed:** B16 mobile/domain handoff; B26 event conversion/withdrawal controls; B27 broader safety entry points; B37 anchored history scrolling; B38 search result ordering; B41 untouched mutation errors; B42 native runtime validation; B43 receipt capability copy; B46 broader concurrent archive coverage; B47 reason-required audited platform-admin access; B50 untouched web/native dialogs.

**Still open:** B18 AI host; B20 explicit attendance consent; B21 complete export/download; B28 Singapore-time construction; B29 atomic plan creation; B30 matchmaking concurrency; B33 production public feed; B35 matched-group ownership; B44 immediate session clearing after account deletion; B51 multiple concurrent plans and their chat UI.

The approved multiple-plan and AI workflows remain future work. Keeping extras visible does not imply those extras are complete. No sustained load target or iOS/Android simulator/device runtime has been verified.

## Migration and rollout notes

Migrations `0012_critical_integrity.sql`, `0013_password_auth.sql` and `0014_groups_chat.sql` were applied successfully to the normal local app database after backup and integrity preflight. The migration journal now has 15 entries; all 13 expected schema checks passed. A second migration run was a no-op.

Record counts stayed unchanged: **61 users, 18 groups, 4 expenses, 3 settlements, 24 posts and 14 messages**. The restricted backup is `/private/tmp/wibez-rollout-backup-HEQ5qd/before-0012-0014.dump` (mode 0600); rollout evidence is `/private/tmp/wibez-rollout-backup-HEQ5qd/rollout-result.json`. This is a local database rollout, not a cloud production release. The main API on port 3001 was restarted and returned HTTP 200 with health status `ok`. Expo on port 8081 was restarted/rebuilt and returned HTTP 200. Both remain running. Isolated services on ports 3002, 3003 and 8082 and the disposable PostgreSQL instance on port 55432 were stopped after verification.

- Existing duplicate expense revisions or multiple active group owners must be reconciled before their unique indexes can apply; migrations do not silently discard records.
- The new expense/request group foreign key is `NOT VALID`: new writes are protected, but historical associations still require a separate validation pass.
- Deploy API and clients together for the new password/join/chat contracts. Legacy OTP-only accounts use password recovery to establish a password.
- Configure production `AUTH_SECRET`, mail sender/provider, allowed origins and trusted-proxy handling. Configure the invite domain/app links before claiming installed/uninstalled native handoff works.
- Dependencies now align with Expo 53, React 19, React Native 0.79 and Router 5. Complete actual iOS/Android checks before release.

Project instructions in `CLAUDE.md` and the architecture overview now describe the implemented password/OTP and PostgreSQL chat runtime; AI/receipt/provider proposals are labelled as future work.

See [AUTHENTICATION.md](../AUTHENTICATION.md), [ARCHITECTURE.md](../ARCHITECTURE.md) and the retained [original testing record](TESTING.md) for details. Original audit test counts and failures are historical and are not overwritten by this update.

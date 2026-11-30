# WIBEZ product definition

Updated from source on 30 November 2026. This is the current product scope, with implemented paths separated from unfinished work. It does not certify a live provider, public deployment or real-world venue availability. See [architecture](ARCHITECTURE.md), [Firebase setup](FIREBASE-SETUP.md) and the [hybrid inference specification](hackathon/HYBRID-INFERENCE.md).

## 1. The one-line version

WIBEZ helps existing friend groups in Singapore turn a conversation into an outing they can review, vote on and organise together.

The Firebase hybrid planning path keeps designated private model tasks on the device and uses cloud Gemini for public venue research tasks. People review the draft, sources and booking terms; code computes money and ranks options. WIBEZ never books automatically.

## 2. Why groups come first

The invite-based beta starts with friends who already know each other. A group owns its shared chat and plans, while each member controls their own private planning inputs and votes. The product reduces organiser work without treating silence as agreement or asking a model to decide who owes money.

The Firebase demonstration is the Expo **web** build on a compatible desktop Chrome installation. The app also has native iOS/Android code, but hybrid inference is disabled in the native adapter and those tasks offer manual paths. A phone UI or a successful native export is not evidence of native Nano support.

## 3. The five app tabs and the admin surface

- **Chats:** groups, chat, invitations, plan composition, source-backed suggestion cards, votes and access to group expenses.
- **Explore:** feed posts and joinable open events. This is not stranger matchmaking.
- **W Assistant:** the separate personal assistant, with explicit context selection and reviewed actions. It uses an optional API-side Nebius integration, outside the Firebase hybrid planning path.
- **Wallet:** expense splits, settlement claims, receipt import/OCR and related tools. Members settle each other directly; a claim is not proof of receipt.
- **You:** profile, Wibez meter, settings and the browser-local hybrid-task ledger, **What left your device**.

Staff work the booking request queue in the Next.js `/admin` console. The queue is not a sixth member-facing tab. Every admin request checks the server-side role.

## 4. How planning flows

1. A member explicitly opens **Plan something**. They may fill it manually or ask the on-device task to draft from recent chat.
2. They review the extracted fields and public description before requesting options. A free-text description can contain whatever its author types; field allow-lists do not remove personal information automatically.
3. The API queues retrieval, searches public sources with Tavily and prepares evidence. The creator's browser claims the generation and invokes Firebase AI Logic.
4. Server-side schema and evidence checks constrain the returned options. Code ranks them using available structured preferences and the attribution gate limits what ranking information is released.
5. The member reviews and shares; others react and can inspect an option against their own saved limits and an optional device-local note. Deterministic checks alone are not proof that Nano ran.
6. An explicit choice creates a plan through the existing request/vote flow. Booking review can surface source-backed terms before a request is sent. A request is never labelled as a confirmed venue booking.

See [plan suggestions](PLAN-SUGGESTIONS.md) for the handoff and [plan lifecycle](PLAN-LIFECYCLE.md) for the proposed/review/quote/confirmed/booked distinctions and associated policies. A suggestion card is not the complete unfinished multi-plan host/chat-card experience.

## 5. Privacy and hybrid inference

Private chat-drafting, personal-note fit checks and limits-from-note tasks run on-device or fall back to manual input. Public options, refinements and booking terms may use cloud Gemini. Short public share notes prefer the device. Data class constrains eligible execution; connectivity, model readiness, switches and prompt size determine the actual route.

Chat and saved structured limits already use WIBEZ's backend. Device-only inference means the selected model input is not sent to cloud AI by that path; it does not mean all data stays on the computer or the whole app works offline. Members review what becomes public plan fields. Private notes used by these tasks stay on the device.

The local ledger records hybrid-task routing and declared field metadata, including uncertain failed attempts. It is not a complete network, token or billing audit, and a source label may be derived from the requested mode when the SDK omits it. Remote Config controls the hybrid client path, not every optional AI integration in the product.

## 6. Booking and source evidence

Source-backed options are suggestions, not reservations. An extracted price, listed opening time or dated fixture does not establish current availability. Unknown prices/terms remain unknown. A booking request is handled through the staff queue; only a confirmed booking record permits a venue-booked claim.

The queue uses a pure priority calculation, separate from the venue ranking engine; see [architecture §4](ARCHITECTURE.md#4-priority-scoring--the-formula). The bookable activity list is an input to priority, not a promise of vendor coverage or a published turnaround SLA. Demo venues are dated examples, not partnerships.

## 7. Money and receipts

All calculations use integer cents. Expense shares sum exactly to the expense total; corrections supersede expenses. Member settlement claims stay pending until the recipient confirms. WIBEZ does not hold member-to-member money.

Receipt import/OCR is a separate workflow with review and consent for the cloud processor. It is not on-device Nano receipt scanning, and it does not implement issuing generated receipts. For future receipt generation, the model writes prose only and every money figure must match the code/SQL-computed values. Booking fee, deposit and refund behavior must follow the explicit current contract; historical fee illustrations are not pricing commitments. See [wallet payments](WALLET-PAYMENTS.md).

## 8. Accounts and safety

Existing users sign in with WIBEZ email/password. Firebase email links verify registration and password recovery before setting a WIBEZ password. Sessions live in Postgres and can be revoked. The API additionally supports Firebase Bearer identity; client login/refresh/sign-out migration and unified revocation remain separate work. See [authentication](AUTHENTICATION.md).

The invite-based beta collects no DOB and has no age gate. Before stranger matching is enabled, revisit identity/age policy and complete its safety requirements, including report/block handling, safe first-meet rules and operations capacity. Existing matching routes or schema do not authorize launch.

## 9. Scope: in, unfinished, deferred, cut

### Current beta surfaces

Groups/invites/chat; explicit plan composition; source-backed suggestion generation/review/sharing/reactions/choice; code-based ranking and disclosure controls; request queue/admin; visible booking/payment/expense tools; feed; profile/settings; safety controls. External-provider paths require their own configuration and live acceptance.

### Unfinished

The original per-group planning host (`/plan`), the complete multiple-plan chat-card experience and generated issued receipts remain unfinished. Implemented Firebase draft helpers, suggestion cards, plan records, private assistant and OCR must not be used as evidence that these larger workflows are complete.

### Deferred to v0.2 or later

Stranger matchmaking requires the full safety layer and an explicit launch decision. Also deferred: in-app games, stories, giveaways, board-game delivery, trips, birthday planning, membership tiers, Singpass, venue partnerships, agentic auto-booking and expansion beyond Singapore. Existing screens or experiments do not change this scope.

### Cut from launch

Nightlife as a launch vertical.

## 10. What acceptance means

Use two synthetic accounts to verify sign-in, invite/join, chat, reviewed planning, source inspection, independent reactions and explicit plan choice. Verify manual fallbacks and both private and public inference separately on a compatible browser. Confirm private structured data is not accidentally included in cloud model prompts. Check request/booking wording, wrong-group access, stale retries and payment/settlement states.

Live URL, credentials, provider success and footage must be verified in the intended environment. Unit tests, seeded options and configuration presence do not establish those outcomes. [Judge testing](hackathon/JUDGE-TESTING.md) and the [recording checklist](hackathon/video/RECORDING-CHECKLIST.md) separate these evidence types. No adoption, latency, accuracy, cost-saving or booking conversion target is claimed as an achieved result.

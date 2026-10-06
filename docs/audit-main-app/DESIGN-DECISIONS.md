# WIBEZ audit: behaviour decision tree

This records decisions for the main application at `/Users/shananth/LTA/WIBEZ`. Confirmed choices describe the requested future beta; the current implementation has not been changed to match them.

```mermaid
flowchart TD
    A[Beta: group chat and activity planning] --> B[Extras remain visible]
    A --> C[Email/password login]
    C --> C1[Registration and recovery use email OTP]
    C1 --> C2[Remove beta DOB and age gate]
    C1 --> C3[Pending: existing-account migration and reset session policy]
    A --> D[AI triggered by /plan or button]
    D --> D1[Disclosed recent relevant chat context]
    D1 --> D2[Editable draft and voting plan card]
    D2 --> D3[Explicit yes attendees; organiser finalises]
    D3 --> D4[AI clarifies constraints; material changes reopen affected voting]
    D2 --> M[Multiple concurrent plans in one shared chat]
    M --> M1[Independent votes, dates, attendees, lifecycle and related money]
    M1 --> M2[Create/update choice with plan picker]
    M1 --> M3[Creator organises; role independently transferable]
    A --> E[One owner; transfer and group admins]
    E --> E1[Recorded admin access; archive blocks new plans/chat, preserves debt settlement]
    A --> F[Blocking prevents contact/invites and hides content]
    F --> F1[Shared-group membership explained; necessary debt records retained]
    B --> G[Open events include host in capacity]
    G --> G1[Attendees withdraw; host converts event]
    G1 --> G2[Pending: withdrawal after conversion and event cancellation]
    B --> H[Settlement pending until payee confirms]
    H --> H1[Cancelled terminal; confirmed cannot be cancelled]
    H1 --> H2[Pending: dispute/reversal and payer authorisation rules]
    B --> I[Matching unavailable until verification and safety pass]
    I --> I1[Pending: matched-group ownership and replacement eligibility]
    A --> J[Complete file export; minimal explained retention]
    A --> K[Singapore: SGD, PayNow, Singapore time]
    K --> L[iOS and Android deployment; web for testing]
```

## Confirmed interview answers

| Question | Confirmed answer | Implementation consequence |
|---|---|---|
| Q1 | Email/password login; registration email OTP | Password storage/login/reset are currently missing; existing OTP-only users need migration. |
| Q2 | Group chat and activity planning first | This is the primary journey and test priority. |
| Q3–Q4 | Change host to command or button trigger | Implement `/plan` and a visible AI action; ordinary chat should not trigger autonomous planning. |
| Q5 | OTP recovery; do not prioritise 18+ | Q8 subsequently clarified removal rather than deferral. |
| Q6 | Plan card with votes and attendees | Define structured draft and final plan entities and UI. |
| Q7 | Keep extras visible | Repair or honestly label extras rather than hiding their code/screens. |
| Q8 | Remove DOB and age gate for beta | Update schema/API/UI and matching assumptions coherently; earlier 18+ plan is superseded for beta. |
| Q9 | Explicit yes votes; organiser finalises | Remove silent-member opt-in from final attendance. |
| Q10 | Recommended blocking policy | Prevent new contact/invites, hide blocked content, explain shared groups and retain necessary financial records. |
| Q11 | Host-controlled conversion; host counts; withdrawal allowed | Complete event lifecycle UI and atomic conversion; correct capacity display. |
| Q12 | Recent relevant context, disclosed access, editable draft | Group access disclosure and draft review precede finalisation. |
| Q13 | One owner, transfer, group admins | Implement role management and owner handover. |
| Q14 | Pending until confirmed; cancelled terminal | Separate pending claims from confirmed balances and guard settlement transitions. |
| Q15 | Singapore-only | Persist UTC; interpret/display chosen activity time as Asia/Singapore and amounts as SGD cents. |
| Q16 | Yes to recommended full flow | AI asks for missing details, drafts sourced suggestions, members vote, organiser confirms, material changes reopen voting. |
| Q17 | Yes | Reasoned, auditable admin access; no impersonation; archive blocks new chat/votes/plans but allows debt settlement. |
| Q18 | Yes to recommended unavailable state | Matchmaking stays clearly unavailable until verification/safety prerequisites pass. |
| Q19 | Yes | Deliver a complete file; erase personal data and explain necessary retained records. |
| Q20 | Create/update choice with plan picker | AI never guesses which existing plan to mutate. |
| Q21 | Plan creator organises; transfer allowed | Per-plan organiser independent of group ownership. |
| Additional requirement | Multiple concurrent plans in one group chat | Independent cards, votes, attendees, versions and lifecycle; no shared single active-plan slot. |

## Current round settled

Q16–Q21 are confirmed. Multiple plans use an explicit Create new / Update existing choice with a plan picker. Each plan creator organises it and may transfer that role independently of group ownership. The next detailed specification branches below remain to be resolved before their dependent implementation.

See MULTIPLE-PLANS.md for the confirmed flow, team tasks and acceptance tests.

## Follow-up branches after the current frontier

- Authentication: migration of existing passwordless accounts; reset OTP expiry and lockout; which sessions are revoked on reset; email changes and verification; signup completion after abandoned OTP verification.
- Planning: voting tie/quorum; who can finalise if owner is away; attendee withdrawal; edits after confirmation; whether unknown price/venue blocks finalisation; who may invoke AI when host is disabled.
- AI: context retention, draft visibility, duplicate invocation handling, per-group cost/rate limits, external lookup consent and model fallback. These require the approved plan flow, not guesses.
- Groups: removal effects on previous messages/votes/debts; ownership succession; archived-group reads and role updates; whether admins can see private content without an incident.
- Events: host cancellation, conversion before full capacity, late joins, withdrawal after the event has become a group, and consistency with explicit attendance consent.
- Money: whether recording another member as payer requires consent; correction/reversal authority; disputed confirmations; member departure and outstanding debt; participant approval for group-wide quote acceptance.
- Matching: phone or alternative verification, owner election, first-meet completion after attendance rather than booking, and failed formation recovery. Ask only if enabled matching remains in scope.
- Data: exact export fields, anonymisation of retained ledger/attendance, deletion timing and retention periods, and treatment of old chat bodies/media/payout proxies.

## Definition of shared understanding

Every retained feature has a user story, roles, allowed states, visibility/consent rules, failure/retry behaviour and testable acceptance criteria. Remaining branches are answered or explicitly deferred by the user. Then present the resulting specification for confirmation before implementing changed behaviour. The audit and reversible testing can continue while decisions are pending.

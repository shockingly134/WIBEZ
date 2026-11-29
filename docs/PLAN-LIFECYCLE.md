# Plan lifecycle

The agreed shape of a plan from proposal to completion, settled on 28–29 Nov 2026. The read-only rules live in `packages/core/src/plan-policy.ts`; Postgres still decides which status moves are legal (`transition_request()`, DECISIONS 2026-08-25). Terms are defined in [GLOSSARY.md](../GLOSSARY.md).

## Stages

| Stage | Database statuses | Reached when |
|---|---|---|
| **Proposed** | draft, voting | The plan is created; members vote. |
| **Review** | queued, under_review, info_needed, held | The organiser confirms the time, the exact number of people and an optional booking note. This is the check before the admin console. |
| **Quote** | quoted; accepted until payment is captured | The admin double-checks, then sends a quote. Once the organiser accepts, the card says "Quote accepted · waiting for payment". |
| **Confirmed** | accepted with payment captured; self_serve | The admin confirms the payment arrived. A plan with no booking is confirmed by the organiser at Review. |
| **Booked** | booked | The admin books. Requires a captured payment. |
| **Completed** | booked or self_serve, after the plan's time ends | Shown automatically; not a database status. |
| **Closed** | cancelled, declined, expired | — |

Plans with no booking: Proposed → Review → Confirmed → Completed.

## Time

- A plan has **one chosen time** once the organiser confirms it at Review (`decided_at` set) or it is accepted, booked or self_serve. Before that it offers options, and screens show them as options.
- From Quote onwards the quote's time must be that confirmed time. Changing the time needs a new quote.
- A time with no end is **end unknown**. Where a length is needed (clash warnings), use the one default: 2 hours.

## Headcount and the booking note

- The organiser's stated number of people at Review drives the quote and the payment. Votes keep showing who is going, and voting stays open.
- If the "in" count does not match, the organiser sees "Are you sure this is the exact number?" with **Yes** / **No, let me change it** and **Don't show this again** (a per-organiser setting, reversible in Profile).
- An optional booking note (about 500 characters) goes to the admin with the request. Only the admin and the organiser can see it.
- The organiser can ask for a revised quote with a different number or other changes.

### Review confirmation contract (PR 2a)

- `POST /requests/:id/decide` requires `window_index` and a positive integer `headcount`. Optional `note` is trimmed, limited to 500 characters and stored as `notes`; blank means `null`.
- `headcount_requested` holds the organiser's booking number. `headcount_confirmed` remains the current members' explicit "in" count. Confirmation never supersedes votes. Naming the venue at confirmation, or an organiser's quote change of time or number, records a new plan version for the history but carries every vote and the "in" count over (migration 0042, `wibez.carry_votes`). An edit while voting still supersedes votes.
- Every plan response from the requests routes hides `notes` from everyone except the current organiser and platform admin, including nested mutation responses. Handing over the organiser role transfers access to that note; group ownership or a group-admin role alone does not grant access.
- Authenticated `GET` / `PUT /me/plan-review-settings` reads or writes only the caller's `skip_headcount_confirmation` flag. It defaults to `false`; Profile → Settings → Plan confirmations restores the warning. Skipping the warning never relaxes server validation.
- Quotes for plans with `decided_at` must use the selected time and `headcount_requested`. The admin form displays these as fixed values; the API checks them under the plan's row lock and computes the fee and per-person amount from the stated number. Unknown end times use the shared two-hour default.
- Older queued plans without `decided_at` must be confirmed with `/decide` before a quote. They are never silently treated as having a confirmed window.

### Quote requests (PR 2b)

- The organiser asks for a quote with `POST /requests/:id/quote-requests` once the plan is confirmed with a venue. The request freezes a snapshot of venue, activity, time and number; the admin's quote must match it and the current plan.
- **AI helps but never gates.** With W on for the service and the group, cloud AI drafts line items from fetched venue pages for the admin to check. With W off, or when drafting fails, the request goes to the admin with no draft and the admin prices it by hand.
- The admin cannot move a plan to `quoted`, `accepted` or `booked` with the generic transition; Postgres (`guard_quote_and_booking_stage`, migration 0041) refuses `quoted` without a matching approved request (P0041) and `booked` before the accepted quote is paid in full (P0042).
- The organiser may reject a sent quote (back to Review) or ask for a change of time, number or note: at most 3 changes per plan, then the group plans again. 10 quote requests per organiser per Singapore day ([USAGE_LIMITS.md](USAGE_LIMITS.md)).

Apply migrations `0040_graceful_random.sql`, `0041_cute_colonel_america.sql` and `0042_plan_carry_votes.sql` before deploying the API and clients. Older clients that omit confirmation fields receive a validation error. The private conversation and change checks described below remain PR 2b/2c work.

## Money

- The organiser accepts the quote. The PayNow QR shows on the plan card and anyone in the group can pay it. A member taps "I've paid"; the admin checks the account and captures it.
- Cancelling before Booked: full refund, approved by the admin, including after paying.
- Cancelling after Booked: the venue's cancellation fee (entered by the admin, integer cents) plus 10% of that fee. WIBEZ keeps the 10%; the rest of the payment is refunded.
- If the venue cannot book, the admin offers alternatives; if the group declines, the plan is cancelled with a full refund, approved by the admin.
- A no-show deposit is a refundable line inside the PayNow amount, charged or refunded by the admin after the plan's time.

## Venue details and admin questions

- Organiser contact details are collected only when a booking needs them, with consent naming the venue, stored with that booking and deleted after the event. If the organiser declines, the admin cancels or uses the WIBEZ company email.
- Indemnity names: each participant confirms their own.
- Each plan has one private organiser–admin conversation, never seen by other members.
  - **The organiser** can only send a **change suggestion** (number of people, date or time), from Review until the quote is accepted. They can reply freely only after the admin opens a conversation.
  - **The admin** can message at any stage from Review onwards, and closes the case once it is solved or the change is made.
- **Booking note:** the organiser's optional note at Review is stored in `notes` and visible only to the organiser and the admin.

## Change suggestions

1. The organiser sends a suggestion. Date/time and number of people are required fields at Review; a suggestion changes one or more of them.
2. **Code** rejects what is impossible on its face: a past date, under 24 hours away, zero people, the wrong stage, or a fourth requote.
3. **On-device AI** (Gemini Nano) reads the note and checks whether it looks possible.
4. **Cloud AI** (Gemini through Firebase AI Logic) takes a second look, at anything the note asks for: time, date, number of people, venue rules, opening hours, capacity, additions. It may read public sources, such as the venue's own pages, its reservation page, Google reservation listings and search results.
   - **It may reject only with accurate, valid evidence:** a quote from a fetched source with its link and the time it was checked, or a fact already on the plan. A guess, or the absence of information, is never a reason to reject.
   - Code checks every rejection before anyone sees it: a quoted line must appear word for word in the fetched page, the same rule as the existing truth gates. A rejection that fails this check goes to the admin instead.
   - It never tells anyone something is possible or available; at most it passes the suggestion to the admin as "looks possible".
5. **The admin** double-checks and approves or refuses.

- Unavailable AI, or no answer at step 3 or 4: the suggestion goes on to the admin. Nothing is lost.
- A rejection is labelled as from W (AI), with its reason and source, visible to the admin, and the organiser can still **Send to admin anyway**.
- The waiting quote is withdrawn only once a suggestion passes the checks, and the plan returns to Review. If the admin cannot make the change, they resend the original terms as a new quote.
- **At most 3 requotes per plan from organiser suggestions.** After that no more are approved and the group plans again from the start.
- The organiser's note reaches cloud AI only at step 4; the note box and the privacy screen say so.

## After the quote is accepted

- Once the quote is accepted, the organiser cannot suggest changes any more; they can still reply when the admin opens a conversation.
- **The admin can propose a change** to a paid plan awaiting booking whenever something would stop it being booked exactly as confirmed: new costs or additions, a different time, or the venue cannot book. The organiser accepts it or cancels with a full refund.

## Private notifications

Every one of these goes to each person's own device and is never posted in the group:

- **Clash warning**: when the admin sends a quote (and again on a revised quote that changes the time), to each "in" member, naming only their own clash. For a plan with no booking, when the organiser confirms it. A warning never changes the plan.
- **Add to calendar**: when a plan is Booked, each "in" member gets "Add to your calendar?" with **Add** / **Not now**. A Profile setting, off by default, adds booked plans automatically and says "Added to your calendar" with **Remove**.

All follow each person's notification settings.

## Where plans show

- **Home, beside the chats**: booked plans and confirmed no-booking plans the member said "in" to, soonest first, hidden once Completed.
- **Each group chat**: everything else behind a small "Active plans" button.

## Permissions

| Action | Who | When |
|---|---|---|
| Vote | Current members | Proposed, and in Review while queued or waiting for information (today's rule) |
| Edit plan details | Organiser | Proposed |
| Confirm time, number and note | Organiser | Proposed, at least one "in" vote, time more than 24 hours away |
| Hand over the organiser role | Organiser | Until Booked |
| Ask for a revised quote | Organiser | Quote |
| Accept the quote | Organiser | Quote, not expired |
| Pay | Anyone in the group | After the quote is accepted |
| Cancel | Organiser, group owner or admin | Fees as above |
| Take the venue's alternative, or decline and cancel | Organiser | Booked, when the venue fell through |
| Add to calendar | Each "in" member, privately | Booked |
| Clash warning | Each "in" member, privately | Quote sent (or confirmed, with no booking) |
| Rebook | Any member | Completed or Closed |
| Review, ask for info, hold, quote, decline, book, offer alternatives, record attendance | Platform admin | The admin stages |

## Order of work

0. Catch `refactor/plan-lifecycle` up with main.
1. Read-only plan policy module, this document and the glossary; replace duplicated status lists. Then the screens: chosen time, home Upcoming, the "Active plans" button. No behaviour change beyond the agreed display fixes.
2. Review, in three PRs:
   - 2a: required date/time and number at confirmation, the booking note hidden from other members, the "Are you sure?" prompt with its saved setting, quotes locked to the confirmed time and number.
   - 2b: the organiser–admin conversation, change suggestions, quote withdrawal, the 3-requote limit, admin-proposed changes after payment.
   - 2c: the on-device and cloud AI checks, and the privacy wording.
3. Payment before booking.
4. Cancellation fee, refunds and the no-show deposit (migration; money tests required).
5. (Folded into 2b.)
6. Venue contact details with consent and deletion.
7. The 27 Nov decisions: rebook only finished plans; headcount counts current members only.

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

## Money

- The organiser accepts the quote. The PayNow QR shows on the plan card and anyone in the group can pay it. A member taps "I've paid"; the admin checks the account and captures it.
- Cancelling before Booked: full refund, approved by the admin, including after paying.
- Cancelling after Booked: the venue's cancellation fee (entered by the admin, integer cents) plus 10% of that fee. WIBEZ keeps the 10%; the rest of the payment is refunded.
- If the venue cannot book, the admin offers alternatives; if the group declines, the plan is cancelled with a full refund, approved by the admin.
- A no-show deposit is a refundable line inside the PayNow amount, charged or refunded by the admin after the plan's time.

## Venue details and admin questions

- Organiser contact details are collected only when a booking needs them, with consent naming the venue, stored with that booking and deleted after the event. If the organiser declines, the admin cancels or uses the WIBEZ company email.
- Indemnity names: each participant confirms their own.
- The admin asks for more information in a private thread on the plan (status `info_needed`); the organiser gets a notification and a reply box. Group members do not see it.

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
2. Review: stated number with its prompt, the booking note, quotes using the confirmed time and number, revised quotes.
3. Payment before booking.
4. Cancellation fee, refunds and the no-show deposit (migration; money tests required).
5. Admin-to-organiser thread.
6. Venue contact details with consent and deletion.
7. The 27 Nov decisions: rebook only finished plans; headcount counts current members only.

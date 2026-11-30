# Plan lifecycle

The agreed shape of a plan from proposal to completion, settled on 28–29 Nov 2026. The read-only rules live in `packages/core/src/plan-policy.ts`; Postgres still decides which status moves are legal (`transition_request()`, DECISIONS 2026-08-25). Terms are defined in [GLOSSARY.md](../GLOSSARY.md).

## Stages

| Stage | Database statuses | Reached when |
|---|---|---|
| **Plan** | draft | The plan is created. |
| **Review** | voting; queued, under_review, info_needed, held without a confirmed time | The group is deciding. |
| **Confirmed** | queued, under_review, info_needed, held with a confirmed time; self_serve | The organiser confirms the time, the exact number of people and an optional booking note. A plan with booking is now with the admin. |
| **Quote** | quoted | The admin double-checks, then sends a quote. |
| **Finalised** | accepted | The organiser accepts the quote. Payment happens here; it is not booked yet. |
| **Booked** | booked | The admin books. Requires a captured payment. |
| **Completed** | booked or self_serve, after the plan's time ends | Shown automatically; not a database status. |
| **Cancelled** | cancelled, declined, expired | Declined and expired plans keep their own labels on screen. |

Plans with no booking: Plan → Review → Confirmed → Completed.

## Time

- A plan has **one chosen time** once the organiser confirms it (`decided_at` set) or it is accepted, booked or self_serve. Before that it offers options, and screens show them as options.
- From the quote onwards the quote's time must be that confirmed time. Changing the time needs a new quote.
- A time with no end is **end unknown**. Where a length is needed (clash warnings), use the one default: 2 hours.

## Headcount and the booking note

- The organiser's stated number of people at Review drives the quote and the payment. Votes keep showing who is going, and voting stays open.
- If the "in" count does not match, the organiser sees "Are you sure this is the exact number?" with **Yes** / **No, let me change it** and **Don't show this again** (a per-organiser setting, reversible in Profile).
- An optional booking note (about 500 characters) goes to the admin with the request. Only the admin and the organiser can see it.
- The organiser can send a change request for a different number or other changes (see Change suggestions).

### Review confirmation contract (PR 2a)

- `POST /requests/:id/decide` requires `window_index` and a positive integer `headcount`. Optional `note` is trimmed, limited to 500 characters and stored as `notes`; blank means `null`.
- `headcount_requested` holds the organiser's booking number. `headcount_confirmed` remains the current members' explicit "in" count. Confirmation never supersedes votes. Naming the venue at confirmation, or an approved change of time, records a new plan version for the history but carries every vote and the "in" count over (migration 0042, `wibez.carry_votes`). An edit while voting still supersedes votes.
- Every plan response from the requests routes hides `notes` from everyone except the current organiser and platform admin, including nested mutation responses. Handing over the organiser role transfers access to that note; group ownership or a group-admin role alone does not grant access.
- Authenticated `GET` / `PUT /me/plan-review-settings` reads or writes only the caller's `skip_headcount_confirmation` flag. It defaults to `false`; Profile → Settings → Plan confirmations restores the warning. Skipping the warning never relaxes server validation.
- Quotes for plans with `decided_at` must use the selected time and `headcount_requested`. The admin form displays these as fixed values; the API checks them under the plan's row lock and computes the fee and per-person amount from the stated number. Unknown end times use the shared two-hour default.
- Older queued plans without `decided_at` must be confirmed with `/decide` before a quote. They are never silently treated as having a confirmed window.

### Quote requests (PR 2b)

- The organiser asks for a quote with `POST /requests/:id/quote-requests` once the plan is confirmed with a venue. The request freezes a snapshot of venue, activity, time and number; the admin's quote must match it and the current plan.
- **AI helps but never gates.** With W on for the service and the group, cloud AI drafts line items from fetched venue pages for the admin to check. With W off, or when drafting fails, the request goes to the admin with no draft and the admin prices it by hand.
- The admin cannot move a plan to `quoted`, `accepted` or `booked` with the generic transition; Postgres (`guard_quote_and_booking_stage`, migration 0041) refuses `quoted` without a matching approved request (P0041) and `booked` before the accepted quote is paid in full (P0042).
- The organiser may reject a sent quote (back to Review). Changes go through a change request the admin approves (below); `POST /requests/:id/quote-requests` with a `revision` answers 409 `change_suggestion_required`. 10 quote requests per organiser per Singapore day ([USAGE_LIMITS.md](USAGE_LIMITS.md)).

### Conversation and change requests (PR 2b)

- Organiser: `GET /requests/:id/conversation`, `POST .../conversation/messages`, `POST /requests/:id/change-suggestions`, `POST .../change-suggestions/:sid/withdraw`.
- Admin: `POST /admin/requests/:id/conversation/{messages,open,close}`, `POST /admin/change-suggestions/:sid/{approve,refuse}`.
- Postgres (migration 0043) enforces that the organiser replies only while the conversation is open (P0043), a request cannot be edited or re-decided (P0044), messages are append-only apart from redaction (P0045), and the booking note cannot change after Review (P0026).
- Account deletion redacts that account's messages and request notes and withdraws its open request. The account export includes what the account wrote.

- Advice (PR 2c, migration 0044, table `plan_change_advice`): `GET /change-suggestions/:sid/model-input`, `POST .../check-output`, `.../check-failed`, `.../device-check`, all for the organiser who sent the request. `GET /admin/requests/:id` returns `change_advice`. Postgres holds no state that rejects, and refuses a verified concern without a citation.

Apply migrations `0040_graceful_random.sql`, `0041_cute_colonel_america.sql`, `0042_plan_carry_votes.sql`, `0043_plan_conversation.sql` and `0044_change_advice.sql` before deploying the API and clients. Payment before booking adds no migration. Older clients that omit confirmation fields receive a validation error, and older clients that send a quote revision are told to suggest a change.

## Money

- The organiser accepts the quote. The PayNow QR shows on the plan card and anyone in the group can pay it. A member taps "I've paid"; the admin checks the account and captures it.
- Cancelling before Booked: full refund, approved by the admin, including after paying.
- Cancelling after Booked: the venue's cancellation fee (entered by the admin, integer cents) plus 10% of that fee. WIBEZ keeps the 10%; the rest of the payment is refunded.
- If the venue cannot book, the admin offers alternatives; if the group declines, the plan is cancelled with a full refund, approved by the admin.
- A no-show deposit is a refundable line inside the PayNow amount, charged or refunded by the admin after the plan's time.

Cancellation fees, refunds and the deposit are not built yet (PR 4).

### Payment before booking (PR 3)

PayNow transfers are manual: WIBEZ does not move money and is not told when it moves.

- `GET /requests/:id`, plan cards and `GET /admin/requests/:id` carry `paid` and `payment_summary` (`due_cents`, `captured_cents`, `claimed_cents`). `paid` means captured payments cover the accepted quote. A claim never counts. The plan stays at **Finalised** either way, with "waiting for payment" or "payment received" beside it.
- **Deadline.** Payment is refused after the accepted quote's `expires_at`, and the QR card shows that time. A member who already sent money can still tap "I've paid" so the admin checks. There is no way yet to extend the deadline of an accepted quote.
- **Short or missing transfers.** The admin records the amount that arrived, or "Not received". For the one-payer QR, the finished row stays as the record and the next QR asks only for what is still owed. A per-member share that was short or not received has no retry yet.
- **Console.** Payments lists claims by plan; the plan page shows what is due, received and claimed, and offers Book once paid in full. Postgres refuses booking before that (P0042).
- **Closed plans.** Money that landed is still recorded; the response says `refund_required` and the console says to refund it by hand. No refund is recorded or sent by WIBEZ yet.
- On capture, the payer and the organiser are told privately.

## Venue details and admin questions

- Organiser contact details are collected only when a booking needs them, with consent naming the venue, stored with that booking and deleted after the event. If the organiser declines, the admin cancels or uses the WIBEZ company email.
- Indemnity names: each participant confirms their own.
- Each plan has one private organiser–admin conversation, never seen by other members. Entries are append-only and timestamped. After a handover the new organiser sees the whole conversation and the old one loses access.
  - **The organiser** can send a **change request** from Review until the quote is accepted, whether or not the conversation is open. They can reply freely only after the admin opens a conversation.
  - **The admin** can message at any stage from Review onwards, and closes the case once it is solved or the change is made.
- **Booking note:** the organiser's optional note at Review is stored in `notes`, visible only to the organiser and the admin, and never overwritten or cleared afterwards. Later text is added to the conversation.

## Change suggestions

1. The organiser sends a request: a different time, a different number of people, a note, or any mix. A note on its own is enough, because the admin may never open the chat. A request with neither a change nor a note is refused.
2. **Code** (not AI) refuses what is impossible on its face: a past time, under 24 hours away, zero people, the wrong stage, or a fourth change of time or number. One request can be open per plan.
3. **AI advises, and never blocks or rejects.** The request is with the admin the moment it is sent; advice is attached beside it afterwards, if at all, and only the admin sees it.
   - **No status waits on AI.** The admin can approve or refuse while a check is running, has failed or never started. A late answer is dropped.
   - **On device first** (web, where Chrome has the model): a first read of the change. It is shown to the admin as unverified.
   - **Cloud second:** the server fetches public pages about the venue (never searching with the organiser's words), the organiser's browser asks cloud Gemini, and the server checks the answer.
   - A concern is shown as verified only when every citation is a quote found word for word in a fetched page, with its link and check time, or a fact on the plan (venue, activity, time, number). Otherwise it is labelled unverified and the citations are dropped. A verified quote shows the words are on the page, not that they apply; the model's reason is always marked unchecked.
   - AI never says something is possible or available; at most "looks possible", which code writes. AI text using those words, or "booked", "reserved" or "confirmed", is removed.
   - No advice when W is off (service or group), on a phone app, offline, when no page is found, when the answer is unusable, or after 10 checks per organiser per Singapore day. The console shows a check that has not answered after 10 minutes as unfinished.
4. **The admin** approves or refuses.
   - **Nothing changes until approval.** The sent quote stays live and can be accepted, which withdraws the open request. So does cancelling or declining the plan.
   - **Approving a change of time or number** withdraws the quote, returns the plan to Review, applies the change keeping everyone's votes, and opens the next quote revision for the admin to price. A plan never priced is only updated and uses no change.
   - **Approving a note on its own** needs an explicit choice: keep the quote (nothing changes, no change used) or needs a new price (the same path as above, and one change used).
   - **Whenever the quote stays live** after a decision and has under 12 hours left, it gets another 24 hours. The expiry cron skips plans with an open request.

- **At most 3 changes per plan.** A quote revision that was waiting and never sent still counts. After that no more are approved and the group plans again from the start; a note on its own can still be sent.
- The organiser's change note reaches cloud AI only through the advice step; the note box and the privacy screen say so. The booking note never does.

## After the quote is accepted

- Once the quote is accepted, the organiser cannot suggest changes any more; they can still reply when the admin opens a conversation.
- Admin-proposed changes (next point) are not built yet; they move to the payments and refunds work (PR 4).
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
| Vote | Current members | Plan and voting, and while queued or waiting for information (today's rule) |
| Edit plan details | Organiser | Plan and voting |
| Confirm time, number and note | Organiser | Plan and voting, at least one "in" vote, time more than 24 hours away |
| Hand over the organiser role | Organiser | Until Booked |
| Ask for a change or send a note to the admin | Organiser | Review and Quote, until accepted |
| Accept the quote | Organiser | Quote, not expired |
| Pay | Anyone in the group | After the quote is accepted |
| Cancel | Organiser, group owner or admin | Fees as above |
| Take the venue's alternative, or decline and cancel | Organiser | Booked, when the venue fell through |
| Add to calendar | Each "in" member, privately | Booked |
| Clash warning | Each "in" member, privately | Quote sent (or confirmed, with no booking) |
| Rebook | Any member | Completed or Cancelled |
| Review, ask for info, hold, quote, decline, book, offer alternatives, record attendance | Platform admin | The admin stages |

## Order of work

0. Catch `refactor/plan-lifecycle` up with main.
1. Read-only plan policy module, this document and the glossary; replace duplicated status lists. Then the screens: chosen time, home Upcoming, the "Active plans" button. No behaviour change beyond the agreed display fixes.
2. Review, in three PRs:
   - 2a: required date/time and number at confirmation, the booking note hidden from other members, the "Are you sure?" prompt with its saved setting, quotes locked to the confirmed time and number.
   - 2b: the organiser–admin conversation, change suggestions, quote withdrawal on approval, the 3-change limit.
   - 2c: on-device and cloud AI advice (never blocking), and the privacy wording. Admin-proposed changes after payment move to 4.
3. Payment before booking.
4. Cancellation fee, refunds and the no-show deposit (migration; money tests required).
5. (Folded into 2b.)
6. Venue contact details with consent and deletion.
7. The 27 Nov decisions: rebook only finished plans; headcount counts current members only.

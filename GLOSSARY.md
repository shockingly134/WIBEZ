# Glossary

The words WIBEZ uses in code, docs and conversation. When a word here names a module or a stage, use it exactly.

## Plans

**Plan.** A group outing someone proposes. One row in `activity_requests`. Older code calls it a "request".

**Organiser.** The member who runs a plan: confirms it, accepts the quote, can hand the role to another member. Starts as the creator.

**Stage.** Where a plan is in its life, as people see it. One of Plan, Review, Confirmed, Quote, Finalised, Booked, Completed, Cancelled. Derived from the database status by the plan policy module; see [docs/PLAN-LIFECYCLE.md](docs/PLAN-LIFECYCLE.md).

**Status.** The database value in `activity_requests.status`. Only `transition_request()` changes it. Several statuses map to one stage.

**Plan (stage).** A draft.

**Review.** The group is deciding: voting, or queued without a confirmed time.

**Confirmed.** The organiser has confirmed the time, number of people and booking note. A plan with booking is then with the admin; a plan with no booking is settled.

**Quote.** The admin has sent a price and time.

**Finalised.** The organiser accepted the quote; payment happens here and the plan is not booked yet.

**Booked.** The admin has booked the venue.

**Completed.** A booked or no-booking plan whose time has passed. Not a database status.

**Cancelled.** Cancelled, declined or expired. Declined and expired keep their own labels on screen.

**Chosen time.** The one time a plan happens at, fixed when the organiser confirms it. Before that a plan has **time options**.

**End unknown.** A time option with no end. Where a length is needed, the default is 2 hours.

**Stated number.** The exact number of people the organiser gives at Review. Drives the quote and payment. Distinct from the **"in" count**, the members who voted yes.

**Booking note.** The organiser's optional note to the admin at Review. Visible to the admin and the organiser only, and never overwritten afterwards.

**Refund.** Money WIBEZ owes back on one payment. **Pending** until an admin transfers it by hand and records it as **sent**. WIBEZ sends nothing itself.

**Cancellation fee.** On a booked plan, the venue's fee plus **WIBEZ's share**, 10% of that fee rounded down.

**No-show deposit.** A refundable amount per person inside a quote's total, kept for each no-show after the plan.

**Proposal.** A change the admin offers on a paid plan; the organiser accepts an option or turns it down.

**Change request (change suggestion).** The organiser asking the admin, after Review and before accepting a quote, for a different time or number, or just sending a note. Only the admin's approval changes the plan.

**W's advice (change request).** What on-device and cloud AI tell the admin about a change request. It never blocks, rejects or delays one. A concern is "verified" only when its quote was found on a fetched page or matches a plan fact.

**Plan conversation.** The private, append-only messages between a plan's organiser and the admin.

**Change.** One of the three revisions a plan's quote can have. The app says "changes".

**Upcoming plan.** A booked plan, or a confirmed plan with no booking, that a member said "in" to and that has not happened yet. Shown on Home.

**Active plan.** A plan still being organised: Plan, Review, Confirmed with booking, Quote or Finalised. Shown behind the "Active plans" button in its group chat.

**Contact request.** The admin asking a plan's organiser for name, phone or email because a booking needs it. The organiser consents, naming the venue, or refuses. The details are deleted after the event.

## Modules

**Plan policy module.** `packages/core/src/plan-policy.ts`. Pure, read-only answers about a plan: its stage, its chosen time, whether it is upcoming, and who may do what now. The API enforces its answers; the app uses them to show buttons. It never changes a status.

**Private notification.** A notification to one member's own device, never posted in the group: clash warnings and add-to-calendar prompts.

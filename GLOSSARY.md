# Glossary

The words WIBEZ uses in code, docs and conversation. When a word here names a module or a stage, use it exactly.

## Plans

**Plan.** A group outing someone proposes. One row in `activity_requests`. Older code calls it a "request".

**Organiser.** The member who runs a plan: confirms it, accepts the quote, can hand the role to another member. Starts as the creator.

**Stage.** Where a plan is in its life, as people see it. One of Proposed, Review, Quote, Confirmed, Booked, Completed, Closed. Derived from the database status by the plan policy module; see [docs/PLAN-LIFECYCLE.md](docs/PLAN-LIFECYCLE.md).

**Status.** The database value in `activity_requests.status`. Only `transition_request()` changes it. Several statuses map to one stage.

**Proposed.** Draft or voting: the group is still deciding.

**Review.** The organiser has confirmed the time, number of people and booking note; the plan is with the admin (queued, under_review, info_needed, held).

**Quote.** The admin has sent a price and time. Includes "quote accepted, waiting for payment".

**Confirmed.** The admin has captured the payment, or a plan with no booking was confirmed by its organiser.

**Booked.** The admin has booked the venue.

**Completed.** A booked or confirmed plan whose time has passed. Not a database status.

**Closed.** Cancelled, declined or expired.

**Chosen time.** The one time a plan happens at, fixed when the organiser confirms it. Before that a plan has **time options**.

**End unknown.** A time option with no end. Where a length is needed, the default is 2 hours.

**Stated number.** The exact number of people the organiser gives at Review. Drives the quote and payment. Distinct from the **"in" count**, the members who voted yes.

**Booking note.** The organiser's optional note to the admin at Review. Visible to the admin and the organiser only.

**Upcoming plan.** A booked plan, or a confirmed plan with no booking, that a member said "in" to and that has not happened yet. Shown on Home.

**Active plan.** A plan still being organised: Proposed, in Review, at Quote, or paid but not yet booked. Shown behind the "Active plans" button in its group chat.

## Modules

**Plan policy module.** `packages/core/src/plan-policy.ts`. Pure, read-only answers about a plan: its stage, its chosen time, whether it is upcoming, and who may do what now. The API enforces its answers; the app uses them to show buttons. It never changes a status.

**Private notification.** A notification to one member's own device, never posted in the group: clash warnings and add-to-calendar prompts.

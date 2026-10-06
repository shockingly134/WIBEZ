# Multiple concurrent plans in one group chat

## Confirmed requirement

A group has one shared chat and may have several plans in progress at once. Planning badminton, dinner and a weekend trip must not overwrite another plan or require a separate group. This requirement does not expand the set of supported activities; each activity remains subject to the product's retained feature scope.

Q20 is confirmed: invoking `/plan` or the AI button offers **Create new plan** and **Update existing plan**, with a plan picker. AI never silently chooses a plan to update.

Q21 is confirmed: each plan's creator initially organises it. The organiser can transfer that role independently of group ownership. Different people can organise different plans in the same group.

## User flow

1. A member invokes `/plan` or presses the AI action.
2. They choose to create a new plan or select an existing plan to update. Existing plans are identified by title, date and status, not title alone.
3. AI reviews disclosed, recent relevant context for the chosen plan and asks for missing constraints. The selected plan ID remains explicit throughout the run.
4. AI produces an editable draft with activity, place, Singapore date/time, estimated costs, sources and unknown details. It does not reserve a venue or claim a booking.
5. The draft appears as a clearly labelled plan card in the shared chat. An active-plans view provides direct access to every ongoing plan.
6. Members vote independently on dates and attendance for that plan. Only explicit yes votes count as confirmed attendees; silent and maybe responses are not yes votes.
7. That plan's organiser finalises it. A material change reopens voting for the changed plan. Other plans retain their votes and state.
8. Completed and cancelled plans remain in history. Cancelling one plan does not close the shared chat or affect another plan.

Specific voting tie/quorum, transfer acceptance and late withdrawal rules are follow-up specification details, not silently approved implementation rules.

## State and isolation requirements

- Every plan has a stable ID belonging to exactly one group.
- Each plan has its own title, constraints, draft/version, organiser, dates, votes, attendees and lifecycle.
- Votes reference a plan and its relevant version. A member may attend plan A and decline plan B.
- AI invocations carry group ID, selected plan ID for updates, input version and a stable retry identity. Distinct intentional new-plan actions may create distinct plans; replaying one intent must not create duplicates.
- Replies, decisions and AI outputs must identify the plan they affect. A reference attached to a message does not create a separate group chat.
- Related booking requests, quotes, payments, expenses and receipts must reference the intended plan/request explicitly. No group-wide “current plan” variable may route money to whichever plan was created most recently.
- Permission checks verify current group membership and the relevant plan organiser role server-side. Group owner and plan organiser are distinct concepts.
- Concurrent AI updates must not overwrite a newer draft without detecting the version conflict. Present a recoverable conflict rather than applying stale output.
- AI must not merge constraints from unrelated conversations into the selected plan. Disclosed context selection and draft review allow members to identify mistakes before publication/finalisation.

Architecture to resolve during implementation: retain existing activity requests as the plan record or introduce a planning entity with an optional booking request. Either design must preserve the requirements above and distinguish plan confirmation from a vendor booking being confirmed.

## Current implementation gap

The database and `/groups/:groupId/requests` endpoint already store and return multiple requests. The UI still favours a single active request:

- `apps/api/src/routes/groups.ts` selects one `live_request` with `LIMIT 1` for home previews.
- `apps/mobile/app/groups/[id]/index.tsx` chooses one active request and labels all other requests as past, which can misclassify another ongoing request.
- `apps/mobile/app/groups/[id]/chat.tsx` has a generic plan-entry action but no multi-plan card index or explicit AI plan selector.
- The AI host is not implemented, so correct context selection and simultaneous-run isolation are not yet testable end to end.

This is recorded as B51, a newly approved requirement gap. It is not evidence that the database restricts a group to one request.

## Team tasks

### Shan — UI and UX

- Design active-plan list and shared-chat cards with stable identifiers and clear status.
- Add Create new / Update existing and plan picker, including no plans, many plans, duplicate titles and archived/completed history.
- Provide separate vote/tally/attendee views for each plan.
- Add organiser transfer flow and material-change approval states.
- Ensure navigation, notifications, replies and pinned cards open the correct plan; preserve chat scroll position.

### Naresh — API and domain logic

- Define plan lifecycle, organiser permissions, organiser transfer and per-plan finalisation.
- Expose all active plans without treating other ongoing requests as past.
- Scope creation, updates, votes, attendees and cancellation to the selected plan/version.
- Connect AI invocation and event/message metadata to the selected plan.
- Preserve existing booking/admin behaviour while distinguishing plan confirmation from booking confirmation.

### Goks — Database and concurrency

- Choose the plan/request relationship and migrations; preserve existing data and independent finance relationships.
- Add stable IDs, organiser relation, version/concurrency control and appropriate indexes/constraints.
- Enforce intent idempotency without blocking distinct simultaneous plans.
- Test concurrent changes, organiser transfers and cross-plan association integrity.

### Satwik — AI and evaluations

- Build create/update run contracts with explicit selected-plan identity and scoped context.
- Evaluate interleaved discussions for two or more plans, ambiguous messages and contradictory constraints.
- Detect stale model output, duplicate invocation, provider failure and cancelled runs.
- Verify only the intended card changes; track model cost and run identity per plan.

## Acceptance and stress cases

1. Create three overlapping plans in one group; all remain visible in shared chat and active-plan navigation.
2. Vote yes on A and no on B; only A counts that member as attending.
3. Edit a confirmed A; only A reopens relevant approval, while B's votes and state remain unchanged.
4. Cancel A while B and C continue; shared chat remains usable and A stays in history.
5. Invoke AI concurrently for A and B with interleaved discussion; each result attaches to the correct plan and does not copy unrelated constraints.
6. Add a quote, payment or expense to A; no related record appears under B.
7. Drop a successful create/AI response and retry; one intent creates one result. A genuinely separate create action may create another plan.
8. Assign different organisers and attendee subsets; transfers/finalisations affect only the selected plan and respect current membership.

These cases are PLAN-07 through PLAN-14 in STRESS-TEST-MATRIX.csv. They are planned acceptance tests, not claimed passes.

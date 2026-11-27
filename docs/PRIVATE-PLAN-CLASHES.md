# Private plan clash check

`GET /me/plan-clashes?start=<ISO timestamp>&end=<optional ISO timestamp>&exclude_request_id=<optional uuid>` checks only the signed-in member. Timestamps need `Z` or an explicit offset; URL-encode `+` offsets. Missing end means a three-hour duration. End must follow start and the proposed interval is limited to 31 days. Unknown or duplicate query parameters are rejected. The typed client method is `api.planClashes({ start, end?, exclude_request_id? })`.

The read-only query uses current `in` votes for the current material plan version, in groups the caller still belongs to that are not archived. An organiser/creator without a current yes vote is not an attendee. Active states are voting, queued, under_review, info_needed, quoted, accepted, booked, self_serve and held. Draft, cancelled, declined and expired plans are excluded. Accepted/booked/self_serve results are marked confirmed; the rest are pending. Pending is not a guaranteed commitment.

Before finalisation, all candidate time windows are checked conservatively. After a decision, only the selected window is checked. Window preferences do not remove candidate times from tentative warnings. Stored windows without an end use the same three-hour fallback. The overlap check adds 30 minutes on either side of the proposed interval **once**, not to both plans. A plan ending exactly 30 minutes before the proposal, or starting exactly 30 minutes after it ends, does not clash (half-open intervals).

Response, inside the normal `data` envelope:

```
{
  "clashes": [{ "request_id": "...", "start": "...Z", "end": "...Z", "state": "pending" }],
  "has_more": false,
  "unknown_time_count": 0
}
```

Results include only the caller's own conflicting plan ids and windows. No group ids/names, titles, other-member details, private notes, or provider calls are involved. Admin status does not permit looking up someone else's clashes; a `user_id` parameter is rejected. Excluding an arbitrary plan id does not reveal whether that plan exists.

Equivalent candidate windows are deduplicated. At most 100 matching windows are returned in time/id order, with `has_more` when more exist. `unknown_time_count` counts eligible plans without any usable time; an empty clash list with unknown times is not proof of availability. This checks WIBEZ plans, not a person's external calendar, and does not block voting or save a verdict. All checks reflect one database-read snapshot; recheck after material changes.

The endpoint uses private/no-store caching. It is ready for frontend integration; this change does not add a UI or send the result to a group/model. No schema migration or remote service setup is needed.

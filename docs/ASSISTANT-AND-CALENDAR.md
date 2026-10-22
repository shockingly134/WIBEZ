# W assistant and main calendar

## Implemented behaviour

The centre W tab opens a personal assistant. The API serves the greeting,
upcoming plans and balances from the authenticated person's PostgreSQL records.
Confirmed settlements affect balances; claimed payments remain pending.

Chat uses an NVIDIA Nemotron model on Nebius Token Factory. The API queues a
durable job and immediately returns `generating: true`; the app polls the private
conversation until a reply or an actionable error is available. Jobs retry up to
three times. Client send identifiers deduplicate retries, and an account can
enqueue eight generations per minute, including failed-message retries.

The assistant only reads group chat when the person explicitly selects a group.
Each request supports at most three groups and up to fifty recent messages per
group from the previous fourteen days. Active membership and the group's AI
switch are checked both when queueing and when processing. Deleted messages and
blocked authors are excluded. The UI discloses that selected chat is sent to the
AI provider. The model receives no access token, password, receipt image or
Google refresh token. References can only point at supplied, authorised records.

Memory is off by default. People can explicitly save, list and delete their
preferences. Turning memory off prevents it being included in new prompts.
Deleting memory does not delete previous conversation messages; delete the
conversation separately to remove those records.

The model can propose only these actions:

| Action | Result after explicit approval |
| --- | --- |
| Group message | Publishes the reviewed text as the approving person, marked as an assistant draft. |
| Create plan | Creates a draft owned by its organiser, with no invented votes or attendees. |
| Update plan | Changes an organiser's draft or voting plan after checking its current version. |
| Add plan to calendar | Adds the reviewed, finalised plan to the person's main Google calendar. |
| Expense draft | Opens a separate expense review step. It does not write the ledger. |

Drafts are editable and have revision numbers. Approval rechecks permissions and
the displayed revision. A plan changed since drafting must be reviewed again.
Local actions and their `host_actions` audit records commit together; calendar
actions are audited before dispatch. There is no payment, booking, arbitrary URL,
shell or autonomous external-message tool.

## API and worker configuration

Set these secrets on the API and background worker, never in `EXPO_PUBLIC_*` or
`NEXT_PUBLIC_*` variables:

```dotenv
ASSISTANT_ENABLED=true
NEBIUS_API_KEY=your-token-factory-key
NEBIUS_BASE_URL=https://api.tokenfactory.nebius.com/v1
NEBIUS_MODEL=nvidia/nvidia-nemotron-3-nano-30b-a3b

GOOGLE_CALENDAR_CLIENT_ID=your-google-web-oauth-client-id
GOOGLE_CALENDAR_CLIENT_SECRET=your-google-web-oauth-client-secret
GOOGLE_CALENDAR_REDIRECT_URI=http://localhost:3001/integrations/google/callback
INTEGRATION_ENCRYPTION_KEY=your-32-byte-key-as-base64-or-64-hex-characters
```

Generate an encryption key with `openssl rand -base64 32`. Keep the same value
on API and worker and back it up securely. Replacing it makes existing refresh
tokens unreadable; disconnect and reconnect affected accounts after rotation.

Use an HTTPS API callback URL in production. The configured redirect must match
the Google Cloud OAuth client's authorised redirect URI exactly. Local HTTP is
accepted only for `localhost` or `127.0.0.1` outside production.

The default model identifier comes from Nebius's published cookbook. Model
availability and billing depend on the project's Token Factory account. Choose
an available NVIDIA model explicitly when necessary. The server rejects a
non-NVIDIA model or an endpoint outside HTTPS Nebius domains. Missing credentials
produce a setup message rather than an invented model response.

Run migrations, the API and `pnpm worker`. The local `./dev` launcher starts the
worker with the app. On Railway deploy the API, worker and PostgreSQL with the
same database configuration; see the deployment documentation. A queued message
cannot complete while the worker is stopped.

## Connect the main Google calendar

1. Enable Google Calendar API in a Google Cloud project.
2. Configure the OAuth consent screen and add test users while the app is in
   testing. Public deployment may require Google's verification process.
3. Create a **Web application** OAuth client and add the exact API callback URI.
4. Set the variables above and restart the API and worker.
5. Sign into WIBEZ with a verified email. For an older account without a stored
   verification marker, complete password recovery using its email link first.
6. In W's settings connect the Google account with that **same email address**.
   The beta requires a case-insensitive exact match. Different addresses and
   Gmail aliases are not automatically treated as the same identity.
7. Review a finalised plan and choose to add it. If another calendar event
   overlaps, the app requires an explicit acknowledgement before proceeding.

Requested scopes are `calendar.events.owned`, `calendar.events.freebusy`, `openid`
and `userinfo.email`. The identity scopes verify the Google account's email and
prevent someone sharing an authorisation link from linking another person's
calendar. Google must report `email_verified: true`, matching the verified WIBEZ
email. Rejected identity tokens are revoked when Google's endpoint is reachable
and are never stored. No separate WIBEZ calendar is created.

OAuth uses a random, hashed, expiring state and PKCE. The state belongs to the
initiating WIBEZ user and is single-use. Refresh tokens use AES-256-GCM with the
user ID as authenticated associated data. OAuth query parameters and provider
credentials are excluded from application logs. Private assistant and callback
responses use `Cache-Control: no-store`.

## Calendar ownership and conflicts

Only plans in `accepted`, `booked` or `self_serve` state with a valid start and end
can be synced. Dates are stored with offsets and presented in Singapore time.
The current plan's first preferred time window is the canonical calendar window;
organisers must place the final chosen window first when confirming a plan.

The server derives deterministic Google event IDs from the user and request IDs
and records each mapping in `calendar_managed_events`. It never accepts an
arbitrary Google event ID from a client. Every mutation targets `primary` and a
tracked WIBEZ event, with no attendee invitations sent by Google.

An approved event follows later WIBEZ plan changes. The worker updates or removes
only those tracked events, removes them after cancellation or membership loss,
and sends conflict warnings through the person's notification preferences.
Google edits never change the group's plan. Disconnecting deletes local tokens,
stops reconciliation and attempts remote token revocation; previously created
events stay in Google Calendar unless the person removes them explicitly.

Availability warnings contain time ranges, not other event titles. An existing
WIBEZ event is excluded by its exact ID rather than subtracting merged free/busy
intervals, which could conceal another overlapping event. A calendar preview is
an observation rather than a reservation; another app may add a conflicting
event after the preview. User calendar operations are serialised in PostgreSQL.
Calendar drafts also store the exact PostgreSQL plan version reviewed by the
person. Approval rechecks that version while holding a share lock on the plan
through the Google write. A changed plan returns `409 plan_changed` before any
Google call and requires a new draft. The direct sync API requires the
`expected_updated_at` value returned by its preview endpoint. Background
reconciliation applies only to previously approved event mappings and can
follow subsequent canonical WIBEZ changes without creating a new approval.

## Operations and current limits

- Proactive assistant suggestions are opt-in, generated from personal plan and
  balance facts, at most once per Singapore day during 09:00–21:00. Notification
  settings independently enforce category controls, quiet hours and the daily cap.
- No live venue search or availability guarantee is provided by the assistant.
  Unknown details must remain unconfirmed.
- Browser inbox delivery works without native push. Physical-device push needs
  Expo/APNs/FCM setup; see `NOTIFICATIONS-AND-JOBS.md`.
- A local test admin is not a verified Google identity and cannot bypass the
  email-binding rule. Use a real verified account to test OAuth.
- External Nebius and Google calls have **not been verified with real project
  credentials** in this implementation session. Tests use mocked provider
  responses with a real isolated PostgreSQL database and the actual auth/routes.
  Complete a real account/device acceptance test before claiming production
  readiness or a working hackathon provider demonstration.

## Account deletion

Deleting an account removes private assistant conversations, messages, memory,
draft actions, Google grants/state/mappings, push devices and notifications,
private receipt images/OCR results, wallet drafts/import previews/preferences,
session tokens and login credentials in the soft-delete transaction. Remote
Google token revocation runs after that commit and cannot undo local deletion if
Google is unavailable. Already-created Google calendar events remain in the
person's calendar. Financial expenses/shares/settlements, attendance and host
audit records retain the tombstoned user ID so other people's history stays
correct. An account with pending payment claims must resolve or cancel them
before deletion. Database owner guards prevent an in-flight request from
recreating the new private records after deletion has won the account lock.

## Source references

- [OpenJarvis source](https://github.com/open-jarvis/OpenJarvis): reference for
  personal sessions, optional memory, scheduled jobs and restricted tools. WIBEZ
  implements these patterns in its existing TypeScript API rather than embedding
  OpenJarvis's runtime.
- [Nebius Nemotron Nano cookbook](https://github.com/nebius/token-factory-cookbook/blob/main/models/nemotron/nemotron3-nano-30b.md):
  model identifier and OpenAI-compatible endpoint configuration.
- [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth)
  and [free/busy API](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query):
  calendar permissions and availability checks.
- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect):
  verified Google identity and OAuth state/PKCE account binding.

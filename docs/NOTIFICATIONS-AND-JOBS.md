# Notifications and background jobs

## What runs where

The API owns notification preferences, the inbox and device registrations. A separate worker uses the same PostgreSQL database to deliver alerts, process AI work, scan receipts, check budgets, prepare recurring expense drafts and synchronise approved calendar events.

Run the worker alongside the local API:

```bash
corepack pnpm@9.14.4 --filter @wibez/api dev:worker
```

For Railway, use a separate worker service with the same repository, environment variables and database connection. Its start command is:

```bash
corepack pnpm@9.14.4 --filter @wibez/api start:worker
```

The worker does not need a public domain or an inbound HTTP port. Apply database migrations before starting either service.

## Native push setup

1. Configure the Expo EAS project ID in the app configuration.
2. Configure APNs credentials for iOS and FCM credentials for Android through EAS.
3. Build and install a WIBEZ development or production build on a physical phone. The browser preview uses the in-app inbox; Expo Go is not the push test target.
4. Set `EXPO_PUSH_ENABLED=true` on the worker. If enhanced Expo push security is enabled, set `EXPO_ACCESS_TOKEN` there too. Keep this token server-side.
5. In WIBEZ, open **You → Settings → Notifications**, then tap **Enable push on this phone**. Opening the app does not request notification permission automatically.
6. Tap **Send test update**. It appears in the inbox and follows the saved category and quiet-hour rules. The worker must be running for native delivery.

See the [Expo push setup documentation](https://docs.expo.dev/push-notifications/push-notifications-setup/) and [Expo push service API](https://docs.expo.dev/push-notifications/sending-notifications/).

Permission, Focus, Do Not Disturb, iOS vibration behaviour and Android notification channel settings remain controlled by the operating system. WIBEZ cannot override them. A successful Expo ticket means Expo accepted the message; it does not prove a person saw it.

## Preferences

- Categories: plans, group messages, expenses/budgets and assistant.
- Delivery: immediate, daily digest at 7pm Singapore time, or off.
- Lock-screen previews: title only by default; full previews are optional.
- Sound, vibration and badges, subject to device support.
- Quiet hours in Singapore time, including periods crossing midnight. Category exceptions bypass only WIBEZ quiet hours.
- Per-group mute.
- Reminder offsets: 24 hours and 1 hour by default, with optional 30-minute and 15-minute reminders.
- Proactive assistant suggestions: disabled by default, with an atomic daily cap of one by default.

Plan reminders use the first canonical, finalised time window and only explicit yes votes. The worker replaces pending reminders after time changes, attendance changes or preference changes. Cancelled plans lose their pending reminders. A reminder delayed past the activity start is discarded.

Notifications never confirm a booking, payment or expense automatically. Recurring expenses produce reviewable drafts. Settlement alerts ask the recipient to confirm only after receiving money.

## Delivery and security

Inbox rows and the first delivery job are committed together. A per-user deduplication key prevents repeat publication. Read state, preferences and device operations are scoped to the authenticated account. Current group membership is checked again before reading group notifications or sending them. Blocked or deleted chat messages do not produce a visible alert.

Device tokens are never returned by the settings API. Registering a token binds that installation to the current signed-in account. Signing out should unregister the installation before clearing the session; registering after an account switch also removes the old binding.

Push contains a notification ID and a fixed internal inbox destination. Full details stay behind authenticated API routes. Title-only mode replaces both the message title and body with generic text.

Delivery uses a unique notification/device record. If a network timeout makes Expo acceptance ambiguous, the delivery is marked `unknown` and is not resent automatically. This avoids duplicate lock-screen alerts; the inbox remains available. Explicit rate-limit rejections use the normal job retry policy. Receipt checks disable tokens reported as `DeviceNotRegistered`.

The queue provides at-least-once execution, not exactly-once external effects. Every handler must use the job key or a unique domain key for its own writes. PostgreSQL leases, heartbeats and `FOR UPDATE SKIP LOCKED` support concurrent workers. Failed jobs retry with bounded exponential backoff; exhausted jobs become `dead`. Three independent queue lanes prevent one long model request from blocking all deliveries. Scheduling, calendar and OCR run independently.

## Inspect operational state

Use a private database connection and run:

```sql
SELECT kind, status, count(*)
FROM durable_jobs
GROUP BY kind, status
ORDER BY kind, status;

SELECT id, kind, attempts, max_attempts, last_error, run_at
FROM durable_jobs
WHERE status = 'dead'
ORDER BY created_at DESC;

SELECT status, error_code, count(*)
FROM notification_deliveries
GROUP BY status, error_code;
```

Job payloads and device tokens are private operational data. Do not expose these tables through public routes. A dead job should be investigated before a deliberate retry; an external action may already have succeeded before its worker stopped.

## Verification

The automated tests cover quiet hours, digest timing, preview privacy, internal links, opt-in daily caps, authenticated ownership, deduplicated enqueue, concurrent claims, dead letters, explicit attendees and reminder rescheduling/cancellation. Native APNs/FCM delivery still requires the configured physical-device test above.

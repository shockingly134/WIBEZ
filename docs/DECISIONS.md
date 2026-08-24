# Decision Log

One line per decision. Date, what you decided, and *why*. Future-you will not remember the why.

| Date | Decision | Why |
|---|---|---|
| 2026-08-24 | Launch vertical is **badminton**, one neighbourhood | Fixed group size of 4, natural weekly cadence, real booking pain, sober and safe for first meets |
| 2026-08-24 | Firebase Auth + Firestore chat, Postgres for everything else | Phone OTP and realtime chat are the two things not worth building; everything queryable belongs in SQL |
| 2026-08-24 | Deposits via card pre-auth, activity payment via PayNow | PayNow is push-based and cannot do authorisation holds; cards can, at zero fee if never captured |
| 2026-08-24 | Singpass deferred to Phase 3 | Requires an ACRA-registered entity, and cannot be the only auth method anyway |
| 2026-08-24 | Membership tier deferred and repriced | S$0.50/mo is below the Stripe fee floor; revisit at ~1,000 weekly actives |

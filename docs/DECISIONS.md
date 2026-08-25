# Decision Log

One line per decision. Date, what you decided, and *why*. Future-you will not remember the why.

| Date | Decision | Why |
|---|---|---|
| 2026-08-24 | Launch vertical is **badminton**, one neighbourhood | Fixed group size of 4, natural weekly cadence, real booking pain, sober and safe for first meets |
| 2026-08-24 | Firebase Auth + Firestore chat, Postgres for everything else | Phone OTP and realtime chat are the two things not worth building; everything queryable belongs in SQL |
| 2026-08-24 | Deposits via card pre-auth, activity payment via PayNow | PayNow is push-based and cannot do authorisation holds; cards can, at zero fee if never captured |
| 2026-08-24 | Singpass deferred to Phase 3 | Requires an ACRA-registered entity, and cannot be the only auth method anyway |
| 2026-08-24 | Membership tier deferred and repriced | S$0.50/mo is below the Stripe fee floor; revisit at ~1,000 weekly actives |
| 2026-08-24 | **v2 pivot: groups replace slots as the core.** Home is a group chat; each group has its own AI host; requests go to a priority queue worked by a human admin | A slot marketplace ignores existing friend groups and forces the founder to invent all supply. Groups create demand; the queue converts it. Matches the original concept doc's "queue of tasks" design |
| 2026-08-24 | Admin console is a keyboard-driven laptop web app, not responsive-mobile | Throughput is the whole point — the queue only has value if it gets cleared daily |
| 2026-08-24 | Priority scoring is a pure tested function, weights tunable weekly | Ranking decides where limited hours go; it must be inspectable and adjustable without a migration |
| 2026-08-24 | Group reliability is a *ranking input*, not a punishment | Makes the Wibez meter buy something visible and immediate rather than only threatening |
| 2026-08-24 | E-receipts: AI writes prose, SQL computes every number, with a verbatim-match validation gate | A hallucinated figure on a real receipt is unrecoverable trust damage |
| 2026-08-24 | Open signup and unlimited test users **for now**; verification returns before matchmaking opens | Gates make development miserable and there's nobody to protect yet — but strangers meeting strangers changes that |
| 2026-08-24 | Timeline extended 12 → 16 weeks; feed and matchmaking are weeks 11–14 | Group chat + admin console + feed + matchmaking is four products. 12 weeks at 1–2 hrs/day would mean cutting two of them |
| 2026-08-24 | Bookable-activity list published in-app, starting with court sports, bowling, group dining, karaoke | Keeps admin focus without telling groups what they're allowed to want |

# WIBEZ — Product Definition

**Version 1.0 · 24 Aug 2026 · Owner: Shananth**

---

## 1. The one-line version

> **WIBEZ is where you book a seat at an activity, not a friendship.**
> Pick a slot — badminton Thursday 7pm, hawker dinner Saturday — and we place you in a small group of verified 18+ people, an AI host locks in the logistics, and the thing actually happens.

## 2. The problem, stated honestly

Two different people have the same pain, and it is *not* "I can't find friends":

| Who | What they actually say | The real failure |
|---|---|---|
| **Newcomer / solo** | "I've been in SG 8 months and I still do nothing on weekends." | Meeting people requires a cold approach and risks rejection. |
| **Existing friend group** | "Our group chat has 47 unread messages and we haven't met in 3 months." | Nobody wants to be the one who organises. Coordination is unpaid labour. |

Both failures are **coordination failures, not connection failures.** Bumble BFF, Meetup and every "friend app" attacks connection. That's why they have huge signup numbers and dead group chats. WIBEZ attacks coordination.

**The thesis:** friendship is a by-product of repeatedly showing up to the same thing. Our job is to make showing up frictionless and near-certain. Not to make people like each other.

## 3. The wedge — and what we are cutting

Your PDF has roughly twenty good ideas in it. Shipping twenty ideas as a solo founder is how projects die at month four. Here is the cut.

### ✅ In the MVP (v0.1 — closed beta)

1. **Slot board** — browse upcoming activity slots in Singapore, filtered by activity, date, neighbourhood, price.
2. **Join a slot** — one tap. No messaging a stranger. No swiping. No rejection.
3. **Group formation** — when a slot hits its minimum, a group chat opens with the confirmed members.
4. **AI host in the chat** — proposes the exact plan, answers "where do we meet", nudges silent members, handles someone dropping out, posts the reminder the night before.
5. **Trust layer v1** — phone OTP + selfie liveness + 18+ attestation. Public venues only. First meets are group-only (minimum 4 people). In-app report + block.
6. **Wibez Score** — a visible show-up rate. Attendance confirmed by a host check-in code at the venue.
7. **Deposit + booking fee** — S$5 refundable deposit to hold a seat, S$2 platform fee on booked activities.
8. **Web + mobile** — Next.js marketing/browse site for SEO and sharing, Expo app for the real product.

### ⏸️ Deliberately deferred (v0.2 – v1.0)

Board-game delivery · in-app charades and party games · posts, stories and the annual giveaway · overseas trip planning · birthday surprise planning · movie tickets · MBTI-style personality matching · the $0.50 membership · gym partnerships · Singpass verification (needs an ACRA-registered entity — see §7) · club/nightlife ticketing · expansion beyond Singapore.

**Why defer them:** every one of these is a *retention or margin* feature. None of them fixes the only thing that can kill you in month one, which is **an empty slot board**. Build them when you have people showing up weekly and complaining about what's missing.

### ❌ Cut permanently

- **Anything nightlife-adjacent as the launch vertical.** Clubbing has the worst safety profile, the worst flake rate, and the worst first impression for a brand-new trust product. Add it at v1.0 once your reputation system has teeth.
- **The last line of your doc.** You know the one. It would make the product un-fundable, un-listable on the App Store, and un-defensible in any safety review. Delete it from every future version of the deck.

## 4. Pick one vertical. Start with badminton.

Do not launch with fifteen activity types and three slots each. Launch with **one activity, one neighbourhood, one weekly cadence** and own it.

**Recommendation: badminton.**

| Why badminton wins as the wedge | |
|---|---|
| **Fixed group size** | Doubles = exactly 4. Your matching problem becomes trivial. |
| **Natural weekly cadence** | Retention is built into the activity, not into your notification strategy. |
| **Court booking is a real, painful job** | ActiveSG courts genuinely are hard to get. Your $2 fee buys something people already want. |
| **Skill level is a legible filter** | "Beginner / social / competitive" is a matching dimension people self-report honestly. |
| **Cheap and sober** | Low stakes for a first meet with strangers. Great safety profile. |
| **Existing WhatsApp behaviour** | SG already has hundreds of ad-hoc badminton chat groups. You're formalising a habit, not creating one. |

Once badminton retains, the second vertical is **hawker/dinner meetups** (zero booking complexity, high frequency), then **running / East Coast**, then **hiking + uni orientation groups**, then paid/ticketed events.

## 5. The three loops

Everything in the product should serve one of these. If a feature serves none, it's deferred.

```
LOOP 1 — DISCOVERY          LOOP 2 — COORDINATION        LOOP 3 — TRUST
Browse slots                 Group chat opens              Check in at venue
  ↓                            ↓                             ↓
Join (1 tap, $5 hold)        AI host proposes plan         Wibez Score updates
  ↓                            ↓                             ↓
Placed in group              Nudges + reschedules          Deposit returned
  ↓                            ↓                             ↓
──────────────────────────→ It actually happens ────────────→ Better slots unlock
```

**Loop 2 is the moat.** Loops 1 and 3 are copyable in a quarter by anyone with funding. An AI host that reliably converts a matched group into a met group is a genuinely hard, genuinely defensible product. Spend your best engineering time there.

## 6. Money

### MVP revenue (keep it boring)

| Line | Amount | Notes |
|---|---|---|
| Booking fee | **S$2 / person / booked activity** | Charged only when WIBEZ does the booking. Free self-organised activities stay free — this is what keeps the board full. |
| Deposit | **S$5, refundable** | Not revenue. Float + behaviour change. Returned on check-in, or credited to the next slot. |
| Venue rebate | 10–20% where negotiated | Later. Don't chase partnerships before you have volume to sell. |

### The deposit mechanic — read this carefully, it has a technical constraint

Your instinct (a refundable deposit filters tyre-kickers) is correct and it's the single highest-leverage anti-flake mechanism you have. But:

- **PayNow via Stripe cannot do authorisation holds.** It's a push-based transfer — money moves or it doesn't. Cost is ~1.3% per transfer.
- To do a true *hold* (money reserved, never actually taken, released on check-in), you need a **card payment with manual capture**. Zero fee if never captured.

**So:** deposit = card pre-authorisation. Activity payment = PayNow (cheap, and what Singaporeans actually want to use). Two payment rails, two different jobs. This is designed into the architecture doc.

### Deferred revenue

Membership at **S$0.50/month** is priced too low to be worth the billing complexity and support burden at MVP scale — the Stripe fee alone eats most of a 50-cent charge. Revisit at ~1,000 weekly actives and price it at S$4.90–S$6.90 for unlimited groups, priority slots, deeper matching and the trip/birthday planners. Your PDF already has the right feature list for it; only the price and timing need changing.

## 7. Trust & safety — the part that decides whether this survives

You're putting strangers in a room together. This section is not optional and it is not a v2 concern.

| Layer | MVP | Later |
|---|---|---|
| **Identity** | Phone OTP + selfie liveness check + explicit 18+ attestation | Singpass/MyInfo (§ below), government-ID scan via Stripe Identity |
| **Exposure** | Public venues only. Minimum 4 confirmed people for a first meet. No 1:1 matching, ever, in v1. | 1:1 unlocked only between users who've attended 3+ shared slots |
| **Behaviour** | Wibez Score (show-up rate) + post-event 1-tap report + block | Graduated sanctions, appeal flow, shadow-limiting |
| **Data** | Chat E2E-encrypted; plans, bookings and reports stored server-side | Independent security review before public launch |
| **Response** | A real human (you) reviews every report within 24h | Trained moderation, on-call rota |

**On Singpass:** it *is* the trust unlock you think it is, and Bumble BFF genuinely can't claim it. But onboarding requires a **Singapore-registered entity with ACRA details**, a justified data-scope request, and — critically — **Singpass cannot be your only authentication option**, so you must build phone/email auth regardless. Treat Singpass as a Phase 3 credibility upgrade after incorporation, not an MVP dependency.

**⚠️ Regulatory flag, not legal advice:** collecting deposits and paying venues on users' behalf can look like a regulated payment activity under Singapore's Payment Services Act. The safe structural pattern is to keep Stripe as the merchant of record and never hold user float in your own account for meaningful periods. Get 30 minutes with a Singapore fintech lawyer before you take real money from real strangers. I'm not a lawyer and this isn't legal advice.

## 8. The thing that will actually kill you

Not the code. **An empty slot board.**

A marketplace with no supply is a dead app, and no amount of Expo polish fixes it. So the first two weeks of the plan are deliberately *not* about writing much code:

**Weeks 1–2, do this manually.** Organise five real badminton sessions in one neighbourhood using nothing but a WhatsApp group and a spreadsheet. Book the courts yourself. Collect $5 deposits by PayNow yourself. Show up. Watch what breaks — who flakes, what people ask, what the group chat needs from a host. You are the AI host, manually, five times.

Everything you learn in those two weeks becomes the AI host's system prompt. This is not a delay; it is the highest-value engineering research you will do on this project, and it happens in parallel with the repo scaffold.

**Success metric for the concierge phase:** 5 sessions run, ≥80% show-up rate, ≥3 people attend more than one session. If you can't hit that by hand, the app won't fix it — the vertical or the neighbourhood is wrong, and it's far cheaper to learn that now.

## 9. What "done" looks like for v0.1

A closed beta of **50 people in one Singapore neighbourhood**, where:

- 10+ slots run per week
- ≥85% of confirmed joiners check in
- ≥40% of attendees join a second slot within 14 days
- The AI host converts a formed group into a met group **without you touching the chat**
- Zero safety incidents, and a report-to-response time under 24 hours

Hit that and you have something real. Miss the retention number and the answer is a better vertical, not more features.

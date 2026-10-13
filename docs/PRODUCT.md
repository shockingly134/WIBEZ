# WIBEZ — Product Definition

**Version 2.1 · 25 Aug 2026 · Owner: Shananth**
*v2 replaces the slot-marketplace model with the group + request-queue model.*
*Historical product definition. Current beta decisions are in [the team plan](TEAM-HACKATHON-PLAN-CURRENT.md); the dated schedule and several auth/age assumptions below have been superseded.*

---

## 1. The one-line version

> **WIBEZ is a group chat that can actually book things.**
> Your group decides what it wants to do. The group's AI host turns that conversation into a booking request. A human reviews the queue, quotes it, books it, and the group gets an e-receipt. If nothing needs booking, the group just goes and does it.

## 2. Why this shape is right

The v1 plan made **slots** the centre — a marketplace of pre-created activities you browse and join. It was wrong for two reasons:

1. **It ignores the group.** Most activity planning happens inside an existing friend group. A marketplace can't serve them; it can only serve strangers.
2. **It puts supply before demand.** Someone has to invent every slot before anyone can join one. That someone is you, forever.

The v2 model inverts it. **Groups create demand; the queue converts demand into supply.** Nobody has to guess what activities to list — the groups tell you, in their own words, and the queue ranks which ones are worth your time. Your original concept doc had this exactly right ("a queue of tasks which has to be done or suggested, then if we can do it we accept it, if not we reject it"). v2 is that.

**The second-order benefit:** the manual concierge work of the first month isn't throwaway. It *is* the admin console, just running on a spreadsheet. You productise your own job rather than building a separate thing.

## 3. The five surfaces

### 🏠 Groups — the home page
The default screen. A list of your groups; each shows recent activity and the status of any live booking request. Tapping in gives you:

- **Chat** with your group
- **Plan something** — the button that starts a request
- **The AI host**, present in the thread, unique to that group
- **Live request card** — where your request sits in the queue, and what it's waiting on
- Members, invite link, group settings

### 📋 The request queue — invisible to users, everything to you
When a group decides on something that needs booking, the AI host turns the discussion into a **structured request**: activity, candidate dates, headcount, budget ceiling, venue preference. It lands in a priority-ranked queue.

You see that queue in an admin console on your laptop. For each request you either **quote it** (enter the real costs; an e-receipt is generated and sent), **decline it** with a reason the host relays kindly, or **ask for more information**. Groups that need no booking never enter the queue at all — the host just helps them organise and gets out of the way.

### 📱 Feed — activities and events, open to join
An Instagram-shaped feed of activity posts: recaps from groups that did something, and open events other people can join. This is how a stranger's first contact with WIBEZ happens, and how groups recruit without you doing marketing.

### 🤝 Two ways to get into a group
1. **Bring your own** — create a group, share an invite link, done. No matching, no waiting. This is the fast path and it should feel effortless.
2. **Find new people** — a personality and interests quiz, then get placed into a formed group of compatible people. Slower, higher-stakes, and it needs a user base to work at all.

### 👤 Profile — the Wibez meter and settings
Your Wibez meter (show-up reliability plus conduct), your activity history, the groups you're in, and account settings: notifications, privacy, blocked users, data export, delete account.

## 4. How a request actually flows

```
GROUP CHAT              AI HOST                  ADMIN QUEUE            BACK TO GROUP
──────────              ───────                  ───────────            ─────────────
"bowling this Sat?"  →  extracts activity,    →  ranked by priority  →  "Quoted: $14/head.
"im in" "same"          dates, headcount,        you review, check      Tap to confirm."
"maybe $15 max"         budget, venue           viability, quote          ↓
                           ↓                        ↓                   one member pays
                     runs the vote,            or decline with        e-receipt to all
                     confirms headcount,       a real reason          booking ref in chat
                     submits to queue                                       ↓
                                                                     attendance → Wibez
```

**And the escape hatch that keeps the product honest:** if the group's plan needs no booking — a picnic, a run, someone's house — the host helps them settle time and place and never touches the queue. **Free activities must stay genuinely free and frictionless**, or the board goes quiet and there's nothing to charge for later.

## 5. The priority queue is the product

You have limited hours. The queue's job is to spend them on the requests most likely to turn into a real, paid, happy activity. Ranking is computed, not vibes — the formula is in `ARCHITECTURE.md` §4, weighing:

| Signal | Why it earns priority |
|---|---|
| **Urgency** | A request for this Saturday beats one for next month |
| **Commitment** | 6 of 6 confirmed beats 2 of 8 "maybes" |
| **Group reliability** | Groups that show up get served first. This is the single strongest incentive in the product |
| **Value** | Headcount × budget, capped so big groups don't crowd out everyone |
| **Staleness** | Age in queue bumps priority so nothing starves |
| **Simplicity** | Things you already know how to book outrank novel ones |

Making group reliability a *ranking* input rather than a punishment is the design choice worth defending: it means the Wibez meter buys you something visible and immediate, rather than only threatening you.

## 6. What you can actually book

The queue accepts any request. What you **promise turnaround on** is a published list, and it starts small:

**Week 1 list:** badminton and court sports, bowling, hawker and restaurant group bookings, karaoke.

Publish it in the app. Requests outside it still get reviewed, they just get a slower SLA and an honest "we can't book this one yet, but here's how you'd do it yourselves." Grow the list as you learn each vendor. This keeps focus without artificially telling groups what they're allowed to want.

## 7. Money

| Line | Amount | When |
|---|---|---|
| **Booking fee** | S$2 per person | Only when WIBEZ books it. Self-organised is free, always |
| **Activity cost** | Pass-through at real cost | Itemised on the receipt. Never marked up silently |
| **Deposit** | S$5 refundable, card pre-auth | Phase 4+, on bookings above a threshold |
| Venue rebate | 10–20% where negotiated | Later, once you have volume to sell |

**Transparency rule:** the e-receipt itemises the real venue cost and the WIBEZ fee as separate lines. A hidden margin on a $14 bowling game is how you lose a group permanently.

**E-receipts:** generated by AI for the human-readable parts — the summary, what's included, meeting instructions, refund terms — but **every number comes from the database**, never from the model. That rule is non-negotiable and it's enforced in the architecture.

## 8. Accounts, verification, and being honest about the tradeoff

For the invite-based iOS/Android beta, existing users sign in with WIBEZ email/password; new registration and password recovery use Firebase email verification links. There is no DOB collection or age gate in this beta. Revisit age and phone verification before stranger matchmaking. The first milestone includes a host that responds only when asked and helps draft an activity plan; booking requests and binding quotes follow after real group use is observed. The [hackathon plan](PLAN-HACKATHON-NEBIUS.md) uses NVIDIA Nemotron on Nebius Token Factory with Tavily venue evidence and group votes. Any listed price is sourced and distinguished from unknown availability or a confirmed booking.

But write it down as a *temporary* state, because the moment strangers meet strangers through matchmaking, it isn't. Before the matchmaking path opens to real users:

- Phone verification becomes mandatory
- No DOB or age gate in the current invite-based beta; revisit before stranger matchmaking
- First meets between matched strangers are group-only, minimum 4, public venues
- Report and block ship *before* matchmaking, not after
- You personally review every report within 24 hours

The invite-link path is much lower risk — those people already know each other — so it can open first. **Sequence matchmaking after the safety layer, not before.** This is the one place in the plan where I'd push back hard if you wanted to move faster.

## 9. Scope: in, deferred, cut

### ✅ v0.1 — the closed beta
Groups + invite links · group chat · per-group AI host · structured requests · priority queue · admin console · quotes · AI-generated e-receipts · payments · Wibez meter · profiles and settings · feed (read + post) · report and block.

Built in this order, which is also the dependency order: **groups + chat → queue + admin console → AI host → quotes/payments/receipts → feed + Wibez meter → safety + ship.** Sprint detail in `ROADMAP.md`, day detail in `DAILY_TASKS.md`.

### ⏸️ Deferred to v0.2+
**Matchmaking — now fully out of v0.1.** It needs a user base and the complete safety layer, and none of the §10 success metrics depend on it. The safety work it requires (report, block, 24h triage, appropriate identity and age policy) still ships inside v0.1, in Sprint 6 — so v0.2 can open the matched path without a safety scramble.

Also deferred: in-app games · stories · annual giveaway · board-game delivery · overseas trips · birthday planning · membership tiers · Singpass · gym and venue partnerships · agentic auto-booking · expansion beyond Singapore.

### ❌ Cut
Nightlife as a launch vertical. The last line of the original concept doc.

## 10. What "done" looks like for v0.1

- **20+ active groups**, most from invite links
- **10+ requests a week** hitting the queue
- **Median time from request to quote under 12 hours**
- **≥85% of quoted requests convert to a booking**
- The AI host takes a group from "should we do something" to a submitted request **without you touching the chat**
- Zero safety incidents; every report answered inside 24 hours

The metric that matters most is the third one. A queue you don't clear is worse than no queue — it's a promise you broke in front of a group of friends.

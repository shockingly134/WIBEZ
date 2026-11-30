# WIBEZ Usage Limits & Rate Constraints

This document defines all usage limits and rate constraints in the WIBEZ platform.

## Overview

All daily limits reset at **midnight Singapore time** (`Asia/Singapore` timezone).

**Cost Protection Philosophy:**
- Daily limits prevent runaway costs and abuse
- Per-user tracking ensures fair distribution across the user base
- Per-group limits for shared resources (booking reviews)
- Monthly limits for external APIs (Tavily web search)

---

## 1. Cloud AI Limits (Firebase AI Logic + Gemini)

### Total Cloud AI Calls: **10 per user per day**

Covers all cloud-based AI tasks:
- Venue suggestions (`compose_options`)
- Venue refinements (`refine_options`)
- Booking reviews (`booking_review`)
- Quote drafts (`quote_draft`)

**Rationale:**
Typical user journey uses ~8-10 calls:
- 2-3 venue searches
- 1-2 refinements
- 2-3 quote requests
- 2 booking reviews

**Implementation:** *(Pending)*
- Track via `host_actions` table with `tool` column
- Count per `input->>'actor_id'` where `created_at >= today()`
- Block at quota with HTTP 429 error

---

## 2. Booking Review Limits

### Reviews per Group: **20 per day**

**Type:** Per-group limit (not per-user)

**Why group-level?**
Multiple members may review the same venue for the same event.

**Reserve strategy:**
50% of daily AI budget reserved for review/judge features (booking reviews and future judge capabilities).

**Freshness window:** 24 hours
- Reviews older than 24 hours must be re-checked before the host can confirm booking
- Prevents stale information (pricing/policy changes)

**Implementation:**
- Track via `host_actions` table where `tool = 'booking_review'`
- Count per `group_id` where `created_at >= today()`
- Block at quota with HTTP 429: `booking_review_daily_cap`

**Cost per review:**
- 2 Tavily credits (1 page extract + 1 search)
- 1 Gemini API call (cloud AI)

---

## 3. Quote Workflow Limits

### A. Quote Requests: **10 per user per day**

Includes both initial requests and revisions. A revision is now opened when the admin approves a change request; it counts toward the organiser's daily total but that approval is never refused with `quote_daily_limit`.

**Example flow:**
1. User requests initial quote (count: 1)
2. User revises quote (count: 2)
3. User revises again (count: 3)
4. User creates new plan and requests quote (count: 4)

**Implementation:**
- Track via `quote_requests` table
- Count per `requested_by` where `created_at >= today()`
- Block at quota with HTTP 429: `quote_daily_limit`

**Cost per quote draft:**
- 1 Tavily credit (1 extract OR 1 search)
- 1 Gemini API call (cloud AI)

---

### B. Quote Revisions: **3 per plan**

Maximum revisions per plan before requiring a new plan.

**Example:**
- Initial quote (revision 0)
- Change #1 (revision 1)
- Change #2 (revision 2)
- Change #3 (revision 3)
- **Next change requires new plan**

**Why?** Prevents infinite revision loops on a single plan.

**Implementation:**
- Track via `quote_requests.revision_number`
- Enforce when a change request is sent and again when the admin approves it (`services/plan-conversation.ts`)
- A change request that is only a note uses a revision only if the admin says it needs a new price
- Block with HTTP 409: `quote_revision_limit`

---

### C. Quote Rejections: **5 per user per day**

**Important:** Rejections do NOT count toward the daily quote request limit.

**Why separate?**
- Allows legitimate comparison shopping (reject quotes from multiple vendors)
- Prevents rejection-spam abuse
- Most users won't legitimately reject >5 quotes per day

**Implementation:** *(Pending)*
- Track via `quote_requests` table where `status = 'rejected'`
- Count per original `requested_by` where `updated_at >= today()`
- Block with HTTP 429: `quote_rejection_limit`

**Current behavior:**
Rejections are NOT currently limited (vulnerability identified).

---

## 4. Plan Creation Limits

### Booking Plans: **10 per user per day**

Plans where `needs_booking = true`.

**Why?**
Prevents abuse via creating unlimited plans to bypass quote limits.

**Rationale:**
Most legitimate users won't create >10 booking events per day.

**Implementation:** *(Pending)*
- Track via `activity_requests` table where `needs_booking = true`
- Count per `created_by` where `created_at >= today()`
- Block with HTTP 429: `booking_plan_creation_limit`

---

## 5. Tavily (Web Search API) Limits

### Monthly Credits: **100 per month**

**Type:** Account-wide limit (all users combined)

**Cost structure:**
| Feature | Credits Used |
|---------|-------------|
| Venue suggestions | 3 (3 searches) |
| Booking review | 2 (1 extract + 1 search) |
| Quote draft | 1 (1 extract OR 1 search) |

**Budget example:**
100 credits = ~25-30 venue searches with booking reviews

**Implementation:**
- Track via `provider_monthly_usage` table
- Key: hashed Tavily API key
- Month: `YYYY-MM` in UTC
- Conservative reservation strategy (reserve before dispatch, never release)
- Block with HTTP 429: `tavily_monthly_limit`

**Override:**
Set environment variable `TAVILY_MONTHLY_CREDIT_LIMIT=<number>` (read on every request)

---

## Change Request Advice

**10 AI checks per organiser per Singapore day** (`CHANGE_CHECK_DAILY_LIMIT`). Each check costs 1 Tavily credit, or 2 when reading the chosen page fails and a search follows, taken from the monthly budget above. Over the limit, or with the budget spent, the change request is still sent to the admin; it carries no advice. The cloud model call is not counted by `CLOUD_AI_DAILY_LIMIT`, which nothing enforces yet.

---

## 6. Review Step Workflow Constraints

### Plan Lifecycle Stages

Each stage has specific constraints to ensure data quality and prevent abuse:

| Stage | Key Constraints |
|-------|----------------|
| **Plan** | - Must have ≥2 options<br>- Options must have venue names |
| **Review** | - Voting period: 1-72 hours<br>- Group members vote thumbs up/down<br>- NO AI limits at this stage |
| **Confirmed** | - Host picks winning option<br>- Must choose date/time window<br>- Must set headcount<br>- Status: `under_review` → `info_needed` |
| **Quote** | - Quote requests: 10/user/day<br>- Revisions: 3/plan max<br>- Rejections: 5/user/day *(pending)*<br>- Must be >24 hours in future<br>- Status: `info_needed` → `awaiting_admin` |
| **Finalised** | - Admin approves quote<br>- Status: `awaiting_admin` → `quoted` |
| **Booked** | - User accepts quote<br>- Triggers payment<br>- Status: `quoted` → `payment_pending` → `confirmed` |
| **Completed** | - After event date passes<br>- Status: `confirmed` → `completed` |

---

## 7. Summary Table

| Limit Type | Value | Scope | Reset Period | Status |
|-----------|-------|-------|--------------|--------|
| Cloud AI calls | 10 | Per user | Daily | ⏳ Pending |
| Booking reviews | 20 | Per group | Daily | ✅ Implemented |
| Quote requests | 10 | Per user | Daily | ✅ Implemented |
| Quote revisions | 3 | Per plan | Lifetime | ✅ Implemented |
| Quote rejections | 5 | Per user | Daily | ⏳ Pending |
| Booking plans | 10 | Per user | Daily | ⏳ Pending |
| Tavily credits | 100 | Account-wide | Monthly | ✅ Implemented |

**Legend:**
- ✅ Implemented and enforced
- ⏳ Pending implementation
- ⚠️ Partially implemented

---

## 8. Error Codes

| HTTP Code | Error Code | Message |
|-----------|-----------|---------|
| 429 | `cloud_ai_daily_limit` | "You have used all 10 AI requests for today. Try again after midnight Singapore time." |
| 429 | `booking_review_daily_cap` | "This group has checked as many venues as it can today. Try again tomorrow." |
| 429 | `quote_daily_limit` | "You have used all 10 quote requests for today. Try again after midnight Singapore time." |
| 429 | `quote_rejection_limit` | "You have rejected the maximum number of quotes for today. Try again tomorrow." |
| 429 | `booking_plan_creation_limit` | "You have created the maximum number of booking plans for today. Try again tomorrow." |
| 429 | `tavily_monthly_limit` | "Tavily monthly search budget reached. Ask an admin to check usage." |
| 409 | `quote_revision_limit` | "This plan has used its three quote changes. Start a new plan." |

---

## 9. Monitoring & Analytics

### Recommended Queries

**Daily Cloud AI usage by user:**
```sql
SELECT 
  input->>'actor_id' AS user_id,
  COUNT(*) AS calls_today
FROM host_actions
WHERE tool IN ('compose_options', 'refine_options', 'booking_review', 'quote_draft')
  AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Singapore') AT TIME ZONE 'Asia/Singapore')
GROUP BY user_id
ORDER BY calls_today DESC;
```

**Daily booking reviews by group:**
```sql
SELECT 
  group_id,
  COUNT(*) AS reviews_today
FROM host_actions
WHERE tool = 'booking_review'
  AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Singapore') AT TIME ZONE 'Asia/Singapore')
GROUP BY group_id
ORDER BY reviews_today DESC;
```

**Quote request usage:**
```sql
SELECT 
  requested_by,
  COUNT(*) AS requests_today
FROM quote_requests
WHERE created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Singapore') AT TIME ZONE 'Asia/Singapore')
GROUP BY requested_by
ORDER BY requests_today DESC;
```

**Tavily monthly burn rate:**
```sql
SELECT 
  month,
  reserved_credits,
  requests,
  ROUND(reserved_credits::decimal / requests, 2) AS avg_credits_per_request
FROM provider_monthly_usage
WHERE month = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')
ORDER BY month DESC;
```

---

## 10. Future Considerations

### Potential Adjustments

**If users consistently hit limits:**
- Increase daily limits based on actual usage data
- Consider weekly limits with daily soft caps
- Implement tier-based limits (free vs paid users)

**If costs are too high:**
- Decrease limits
- Add exponential backoff for repeated requests
- Implement request throttling (e.g., max 1 AI call per minute)

**Advanced features:**
- Carryover unused quota to next day (up to 2x daily limit)
- Priority queue for premium users
- Real-time cost dashboard for admins
- Per-user cost tracking and billing

---

## Configuration

All limits are centralized in `apps/api/src/services/usage-limits.ts`.

To override Tavily monthly limit:
```bash
export TAVILY_MONTHLY_CREDIT_LIMIT=200
```

All other limits are hardcoded constants (can be moved to env vars if needed).

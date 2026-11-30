/**
 * Centralized usage limits and rate constraints for WIBEZ.
 *
 * All limits reset at midnight Singapore time (Asia/Singapore timezone).
 * 
 * Cost Protection Strategy:
 * - Daily limits prevent runaway costs and abuse
 * - Per-user tracking ensures fair distribution
 * - Per-group limits for shared resources (booking reviews)
 * - Monthly limits for external APIs (Tavily)
 */

// ============================================================================
// CLOUD AI LIMITS (Gemini via Firebase AI Logic)
// ============================================================================

/**
 * Total cloud AI calls per user per day across all AI features.
 * Covers: venue suggestions, refinements, booking reviews, quote drafts.
 * 
 * Typical usage: 2-3 venue searches + 1-2 refinements + 2-3 quotes + 2 reviews = ~8-10 calls
 */
export const CLOUD_AI_DAILY_LIMIT = 10;

// ============================================================================
// BOOKING REVIEW LIMITS
// ============================================================================

/**
 * Booking review checks per group per day.
 * 
 * Group-level limit since multiple members may review the same venue.
 * 50% of daily budget reserved for review/judge features.
 */
export const BOOKING_REVIEW_DAILY_CAP = 20;

/**
 * Hours before a booking review card becomes stale and must be re-checked.
 */
export const BOOKING_REVIEW_FRESH_HOURS = 24;

// ============================================================================
// QUOTE WORKFLOW LIMITS
// ============================================================================

/**
 * Quote requests per user per day (includes initial requests and revisions).
 * 
 * Prevents quote-spam while allowing legitimate comparison shopping.
 */
export const QUOTE_DAILY_LIMIT = 10;

/**
 * Maximum revisions allowed per plan before requiring a new plan.
 * 
 * Example: Initial quote + 3 revisions = 4 total quote_requests
 */
export const QUOTE_REVISION_LIMIT = 3;

/**
 * Quote rejections per user per day.
 * 
 * Prevents rejection-spam while allowing legitimate quote comparison.
 * Note: Rejections do NOT count toward QUOTE_DAILY_LIMIT.
 */
export const QUOTE_REJECTION_DAILY_LIMIT = 5;

// ============================================================================
// CHANGE REQUEST ADVICE
// ============================================================================

/**
 * AI checks on change requests per organiser per Singapore day. Each fetches
 * public pages (1 or 2 Tavily credits). Over the limit a request is still sent
 * to the admin; it just carries no advice.
 */
export const CHANGE_CHECK_DAILY_LIMIT = 10;

// ============================================================================
// PLAN CREATION LIMITS
// ============================================================================

/**
 * Booking plans (needs_booking=true) per user per day.
 * 
 * Prevents abuse via creating unlimited plans to bypass quote limits.
 * Most legitimate users won't create >10 booking plans per day.
 */
export const BOOKING_PLAN_CREATION_DAILY_LIMIT = 10;

// ============================================================================
// TAVILY (WEB SEARCH API) LIMITS
// ============================================================================

/**
 * Monthly credit limit for Tavily API calls (all users combined).
 * 
 * Cost structure:
 * - Venue suggestions: 3 credits (3 searches)
 * - Booking review: 2 credits (1 extract + 1 search)
 * - Quote draft: 1 credit (1 extract OR 1 search)
 * 
 * Default 100 credits = ~25-30 venue searches with reviews
 */
/** Read on every call so an operator's change (or a test's stub) takes effect without a restart. NaN means invalid. */
export function tavilyMonthlyCreditLimit(): number {
  const raw = process.env.TAVILY_MONTHLY_CREDIT_LIMIT ?? "100";
  return /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
}

// ============================================================================
// USAGE TRACKING
// ============================================================================

/**
 * Table used to track host actions (booking_review, quote_draft, etc).
 * Columns: id, group_id, tool, input, output, created_at, etc.
 */
export const HOST_ACTIONS_TABLE = "host_actions";

/**
 * Table used to track quote requests and rejections.
 * Columns: id, request_id, requested_by, status, revision_number, created_at, etc.
 */
export const QUOTE_REQUESTS_TABLE = "quote_requests";

/**
 * Table used to track Tavily API monthly usage.
 * Columns: key_hash, month, reserved_credits, requests
 */
export const TAVILY_USAGE_TABLE = "provider_monthly_usage";

// ============================================================================
// TIMEZONE
// ============================================================================

/**
 * All daily limits reset at midnight in this timezone.
 */
export const LIMIT_RESET_TIMEZONE = "Asia/Singapore";

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Get the start of the current day in Singapore time.
 */
export function todayStartSingapore(): Date {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: LIMIT_RESET_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dateStr = formatter.format(now);
  return new Date(`${dateStr}T00:00:00+08:00`);
}

/** When today's limits reset: the next Singapore midnight (Singapore has no daylight saving). */
export function tomorrowStartSingapore(): Date {
  return new Date(todayStartSingapore().getTime() + 24 * 60 * 60 * 1000);
}

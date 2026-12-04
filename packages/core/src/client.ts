import type { BookingContact, ContactRequestInput, ContactResponseInput } from "./booking-contacts";
import type { ConfirmPlanInput, PlanReviewSettings } from "./plan-review";
import type { RequestQuoteInput, QuoteRequest, QuoteWorkflow } from "./quote-workflow";
import type { QuoteDraftFailed, QuoteDraftGenerationState, QuoteDraftModelInput, QuoteDraftSubmit } from "./quote-draft";
import type { UpcomingPlans } from "./plan-policy";
import type {
  AdminRefund, BookedAttention, CancelBookingInput, CancellationBreakdown, ChangeProposal, CreateProposalInput, PlanRefund,
  RefundSendInput, RespondProposalInput,
} from "./cancellation";
import type { ChangeSuggestion, ChangeSuggestionInput, PlanConversation, PlanConversationState, PlanMessage, SuggestionApproval } from "./change-suggestions";
import type { ChangeCheckFailed, ChangeCheckModelInput, ChangeCheckSubmit, DeviceCheck, SubmittedChangeSuggestion } from "./change-advice";
import { PlanClashQuerySchema, type PlanClashQuery, type PlanClashResult } from "./plan-clashes";
/**
 * Typed API client — one place that knows the shape of every endpoint, so the
 * Expo app and the Next console cannot drift from each other or from the API.
 *
 * Transport only. No caching, no state; the callers own that.
 */

import type { SplitInput } from "./split";
import type { Group } from "./schemas/group";
import type { GroupMember } from "./schemas/group-member";
import type { ActivityRequest, CreateActivityRequest, GroupPlanCards, PaymentSummary, PlansNeedingVote, Vote } from "./schemas/activity-request";
import type { PrivateUser, RegisterUser, UserRole } from "./schemas/user";
import type { ChatMessage } from "./chat";
import type { MemberPlanningConstraints, PlanningConstraintsInput } from "./schemas/planning-constraints";
import type { PlanningProfile, PlanningProfileInput } from "./schemas/planning-profile";
import type { WaitlistSignup, WaitlistSignupResult } from "./schemas/waitlist";
import { createAssistantClient } from "./assistant";
import { createNotificationsClient } from "./notifications";
import { createWalletPlusClient } from "./wallet-plus";
import { createPlanSuggestionsClient } from "./plan-suggestions";

/** One payment row as the console reconciles it. */
export type AdminPayment = {
  id: string; kind: string; rail: string; status: string; amount_cents: number;
  reference: string | null; payer_name: string; payer_note: string | null; created_at: string;
};

export type AdminPlanPayments = {
  request_id: string; title: string; group_name: string; request_status: string;
  quote_total_cents: number | null; captured_cents: number; collected_cents: number;
  payments: AdminPayment[];
};

export type ApiEnvelope<T> =
  | { data: T; error?: never }
  | { data?: never; error: { code: string; message: string } };

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export type ClientOptions = {
  baseUrl: string;
  /** Firebase ID token. A function, so a refreshed token is picked up. */
  getToken?: () => string | null | Promise<string | null>;
  /**
   * An email-OTP session token. Sent as `Authorization: Session <token>`, a
   * different scheme from the Firebase `Bearer` deliberately: the two are
   * verified in completely different ways and silently trying one as the other
   * is how an authentication bug hides.
   */
  getSessionToken?: () => string | null | Promise<string | null>;
  /**
   * Dev account switcher. Only honoured when the API also has ALLOW_DEV_AUTH
   * set and is not running in production — see `apps/api/src/env.ts`.
   */
  devUserId?: string | null;
  /**
   * Called when the API says the caller is not authenticated.
   *
   * A session lasts a month and can be revoked at any time, so "expired" is a
   * normal thing to happen mid-use rather than an error. Without this the app
   * shows the same failure on every screen with a Retry button that can never
   * work, because retrying an expired token fails identically forever.
   *
   * Not called for the sign-in endpoints themselves: a wrong code is a wrong
   * code, not a lapsed session.
   */
  onUnauthorized?: () => void;
  fetch?: typeof globalThis.fetch;
};

export type GroupSummary = Group & {
  my_role: "owner" | "admin" | "member" | "platform_admin";
  member_count: number;
  live_request: Pick<
    ActivityRequest, "id" | "title" | "activity_type" | "status" | "priority_score"
  > | null;
  /** What the list shows instead of a member count. */
  last_message: {
    body: string; created_at: string; kind: string;
    author_name: string; mine: boolean;
  } | null;
  unread_count: number;
  /** Drives the bell on the chat list — a muted group still counts unread. */
  notifications_muted: boolean;
  last_activity_at: string;
};

export type InvitePreview = {
  group: { name: string; avatar_url: string | null; neighbourhood: string | null; member_count: number };
  valid: boolean;
  reason: string | null;
  expires_at: string;
  uses_left: number;
};

export type MemberWithScore = GroupMember & {
  display_name: string;
  avatar_url: string | null;
  wibez_score: number;
};

export type QueueRow = {
  id: string; title: string; activity_type: string; status: ActivityRequest["status"];
  priority_score: string; headcount_requested: number; headcount_confirmed: number;
  budget_per_head_cents: number | null; preferred_windows: { start: string; end: string }[];
  needs_booking: boolean; created_at: string; queued_at: string | null;
  first_touched_at: string | null;
  /** Set by the group's owner rather than voted in — the headcount is an assumption. */
  decided_at: string | null;
  group_id: string; group_name: string;
  neighbourhood: string | null; member_count: number; group_reliability: number | null;
  is_bookable: boolean;
  hours_waiting: number;
  /** Change requests waiting for the admin. */
  open_suggestions: number;
};

export type LineItem = { label: string; qty: number; unit_cents: number };

export type FeedPost = {
  id: string; kind: "recap" | "open_event"; caption: string | null;
  activity_type: string | null; event_at: string | null; capacity: number | null;
  created_at: string; group_id: string | null;
  author_id: string; author_name: string; author_avatar: string | null;
  group_name: string | null; venue_name: string | null; neighbourhood: string | null;
  like_count: number; comment_count: number; interest_count: number;
  liked_by_me: boolean;
  viewer_joined?: boolean; viewer_host?: boolean;
  media: { url: string; width: number | null; height: number | null }[];
};

export type SocialPerson = {id:string;display_name:string;avatar_url:string|null;bio:string|null;neighbourhood:string|null;following:boolean;follows_you:boolean;shared_groups:number};
export type Connection = {id:string;display_name:string;avatar_url:string|null;requester_id:string;recipient_id:string;status:"pending"|"accepted";incoming:boolean};
export type Story = {id:string;author_id:string;display_name:string;avatar_url:string|null;image_url:string;caption:string;created_at:string;expires_at:string};
export type SocialProfile = {post_count:number;followers:number;following_count:number;following:boolean;follows_you:boolean;posts:{id:string;caption:string|null;image_url:string|null;created_at:string}[]};
export type MyProfile = {
  id: string; display_name: string; avatar_url: string | null; role: UserRole;
  bio: string | null; neighbourhood: string | null;
  languages: string[]; interests: string[];
  wibez_score: number; wibez_band: "excellent" | "good" | "fair" | "poor";
  attended_count: number; no_show_count: number;
  current_streak: number; best_streak: number;
  history: { id: string; title: string; activity_type: string; outcome: string;
             recorded_at: string; group_name: string }[];
};

export type ExpenseRow = {
  id: string; description: string; total_cents: number; split_mode: string;
  spent_at: string; created_at: string; voided_at: string | null;
  collected_by: "member" | "wibez";
  paid_by: string | null; paid_by_name: string | null; paid_by_avatar: string | null;
  participant_count: number; your_share_cents: number | null;
  request_id: string | null;
};

export type ExpenseDetail = ExpenseRow & {
  can_amend: boolean; receipt_id: string | null;
  supersedes: string | null;
  shares: {
    user_id: string; amount_cents: number; input_value: number | null;
    payment_id: string | null; display_name: string; avatar_url: string | null;
  }[];
};

export type SettlementRow = {
  id: string; group_id: string; from_user_id: string; to_user_id: string;
  amount_cents: number; status: "claimed" | "confirmed" | "disputed" | "cancelled";
  method: string; reference: string | null; note: string | null;
  claimed_at: string; confirmed_at: string | null; disputed_at: string | null;
  from_name?: string; to_name?: string;
  foreign_payment: import("./settlement-fx").SettlementForeignPayment | null;
};

export function createClient(opts: ClientOptions) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const base = opts.baseUrl.replace(/\/$/, "");

  type Credential = { scheme: "Session" | "Bearer" | "Dev"; value: string };
  async function credential(): Promise<Credential | null> {
    const [session, token] = await Promise.all([opts.getSessionToken?.(), opts.getToken?.()]);
    if (session) return { scheme: "Session", value: session };
    if (token) return { scheme: "Bearer", value: token };
    const devUser = opts.devUserId;
    return devUser ? { scheme: "Dev", value: devUser } : null;
  }

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };

    const sentAs = await credential();
    if (sentAs?.scheme === "Dev") headers["x-dev-user-id"] = sentAs.value;
    else if (sentAs) headers.authorization = `${sentAs.scheme} ${sentAs.value}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    let res: Response;
    let payload: ApiEnvelope<T>;
    try {
      res = await doFetch(`${base}${path}`, {
        method, headers, signal: controller.signal,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      payload = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
    } catch (error) {
      if (controller.signal.aborted) throw new ApiClientError(0, "request_timeout", "The connection timed out. Check your connection and retry. A submitted change may already have been saved.");
      throw error;
    } finally { clearTimeout(timeout); }
    if (!res.ok || payload.error) {
      const code = payload.error?.code;
      // `unauthenticated` means the identity is gone. Every other 401 — a wrong
      // one-time code, most of all — is the caller's answer being wrong, not
      // their session being over.
      if (res.status === 401 && code === "unauthenticated" && !/^\/auth\/(otp|login|register|password)/.test(path)) {
        // An old request can finish after logout/login or a development account
        // switch. Only the credential actually rejected may expire local identity.
        const current = await credential();
        if (sentAs && current?.scheme === sentAs.scheme && current.value === sentAs.value) {
          opts.onUnauthorized?.();
        }
      }
      throw new ApiClientError(
        res.status,
        payload.error?.code ?? "unknown_error",
        payload.error?.message ?? `Request failed with ${res.status}`,
      );
    }
    return payload.data as T;
  }

  return {
    request,
    assistant: createAssistantClient(request),
    notifications: createNotificationsClient(request),
    walletPlus: createWalletPlusClient(request),
    /** AI-suggested plan options — docs/PLAN-SUGGESTIONS.md. */
    suggestions: createPlanSuggestionsClient(request),
    testTavily: () => request<{ status: "ok" | "empty"; provider: "tavily"; query: string; elapsed_ms: number; result_count: number; results: { title: string; url: string }[] }>("POST", "/dev/provider-checks/tavily"),

    /** Private: always checks the signed-in member, never another user. */
    planClashes: (input: PlanClashQuery) => {
      const query = PlanClashQuerySchema.parse(input);
      const params = new URLSearchParams({ start: query.start });
      if (query.end) params.set("end", query.end);
      if (query.exclude_request_id) params.set("exclude_request_id", query.exclude_request_id);
      return request<PlanClashResult>("GET", `/me/plan-clashes?${params}`);
    },
    health: () => request<{ status: string; timestamp: string }>("GET", "/health"),

    /** Singapore address suggestions for onboarding. The Maps key stays on the server. */
    placeSuggestions: (q: string, session?: string) => {
      const params = new URLSearchParams({ q });
      if (session) params.set("session", session);
      return request<{ suggestions: string[] }>("GET", `/places/suggestions?${params}`);
    },

    // ── identity ──────────────────────────────────────────────────────────
    register: (body: RegisterUser & { signup_ticket: string }) => request<{
      user: PrivateUser; token: string; expires_at: string;
    }>("POST", "/auth/register", body),
    me: () => request<PrivateUser & { wibez_score: number | null }>("GET", "/auth/me"),

    // ── groups ────────────────────────────────────────────────────────────
    listGroups: (includeArchived = false) => request<GroupSummary[]>("GET", `/groups${includeArchived ? "?archived=true" : ""}`),
    createGroup: (body: { name: string; neighbourhood?: string; avatar_url?: string }) =>
      request<GroupSummary & { invite: { token: string; expires_at: string } }>(
        "POST", "/groups", body),
    getGroup: (id: string) =>
      request<GroupSummary & { firestore_path: string }>("GET", `/groups/${id}`),
    updateGroup: (id: string, body: Partial<Pick<Group, "name" | "neighbourhood" | "avatar_url" | "host_enabled">>) =>
      request<Group>("PATCH", `/groups/${id}`, body),
    archiveGroup: (id: string) => request<Group>("POST", `/groups/${id}/archive`),
    listMembers: (id: string) => request<MemberWithScore[]>("GET", `/groups/${id}/members`),
    transferGroup: (id: string, user_id: string) => request<{ owner_id: string }>("POST", `/groups/${id}/transfer`, { user_id }),
    setMemberRole: (id: string, userId: string, role: "admin" | "member") => request<{ user_id: string; role: string }>("PATCH", `/groups/${id}/members/${userId}`, { role }),
    removeMember: (id: string, userId: string) => request<{ removed: string }>("DELETE", `/groups/${id}/members/${userId}`),
    leaveGroup: (id: string) => request<{ left: true }>("DELETE", `/groups/${id}/members/me`),
    muteGroup: (id: string, muted: boolean) =>
      request<GroupMember>("PATCH", `/groups/${id}/members/me`, { notifications_muted: muted }),

    // ── private planning limits: yours only, never anybody else's ─────────
    getMyPlanningConstraints: (groupId: string) =>
      request<MemberPlanningConstraints>("GET", `/groups/${groupId}/planning-constraints/me`),
    /** A full replacement: omitted fields go back to their defaults. */
    putMyPlanningConstraints: (groupId: string, body: PlanningConstraintsInput) =>
      request<MemberPlanningConstraints>("PUT", `/groups/${groupId}/planning-constraints/me`, body),
    deleteMyPlanningConstraints: (groupId: string) =>
      request<{ deleted: boolean }>("DELETE", `/groups/${groupId}/planning-constraints/me`),
    // ── first-run planning profile: yours only, the default for every group ──
    getMyPlanningProfile: () => request<PlanningProfile | null>("GET", "/me/planning-profile"),
    putMyPlanningProfile: (body: PlanningProfileInput) => request<PlanningProfile>("PUT", "/me/planning-profile", body),

    // ── public ────────────────────────────────────────────────────────────
    /** Same answer whether or not the address was already listed. */
    joinWaitlist: (body: WaitlistSignup) => request<WaitlistSignupResult>("POST", "/waitlist", body),

    // ── invites ───────────────────────────────────────────────────────────
    previewInvite: (token: string) => request<InvitePreview>("GET", `/invites/${token}`),
    acceptInvite: (token: string) =>
      request<{ group: Group; my_role: "member" }>("POST", `/invites/${token}/accept`),
    listInvites: (groupId: string) =>
      request<{ id: string; token: string; expires_at: string; max_uses: number;
                use_count: number; revoked_at: string | null }[]>(
        "GET", `/groups/${groupId}/invites`),
    createInvite: (groupId: string, body: { ttl_days?: number; max_uses?: number } = {}) =>
      request<{ id: string; token: string; expires_at: string }>(
        "POST", `/groups/${groupId}/invites`, body),
    revokeInvite: (groupId: string, inviteId: string) =>
      request<{ id: string; revoked_at: string }>(
        "POST", `/groups/${groupId}/invites/${inviteId}/revoke`),

    // ── requests ──────────────────────────────────────────────────────────
    listRequests: (groupId: string) =>
      request<ActivityRequest[]>("GET", `/groups/${groupId}/requests`),
    /** Every plan in the group with its votes, oldest first, for the chat's plan cards. */
    planCards: (groupId: string) =>
      request<GroupPlanCards>("GET", `/groups/${groupId}/plan-cards`),
    /** Plans across the caller's groups still waiting for their answer, oldest first (max 10). */
    plansNeedingVote: () =>
      request<PlansNeedingVote>("GET", "/me/plans-needing-vote"),
    /** Booked and confirmed no-booking plans the caller said "in" to, soonest first (max 20). Home's Upcoming list. */
    upcomingPlans: () =>
      request<UpcomingPlans>("GET", "/me/upcoming-plans"),
    createRequest: (groupId: string, body: CreateActivityRequest) =>
      request<ActivityRequest>("POST", `/groups/${groupId}/requests`, body),
    getRequest: (id: string) =>
      request<ActivityRequest & {
        votes: unknown[]; quote: unknown; booking: unknown; paid?: boolean; payment_summary?: PaymentSummary;
        /** Money WIBEZ owes back or has sent back on this plan, shown to every member. */
        refunds?: PlanRefund[]; cancellation?: CancellationBreakdown | null;
        /** Only the organiser (and a platform admin) is given this. */
        open_proposal?: ChangeProposal | null;
        cancel_requested?: boolean;
      }>(
        "GET", `/requests/${id}`),
    /** `planVersion` is the version on screen; a stale one is a 409, not a vote. */
    vote: (id: string, vote: Vote, windowPrefs: number[] = [], planVersion?: number) =>
      request<{ request: ActivityRequest }>(
        "PUT", `/requests/${id}/vote`,
        { vote, window_prefs: windowPrefs, ...(planVersion ? { plan_version: planVersion } : {}) }),
    submitRequest: (id: string) =>
      request<{ request: ActivityRequest; priority: unknown }>("POST", `/requests/${id}/submit`),
    cancelRequest: (id: string) => request<ActivityRequest & { refunds?: PlanRefund[] }>("POST", `/requests/${id}/cancel`),
    /** Asks WIBEZ to cancel a booked plan. Only the admin can cancel it. */
    requestBookingCancellation: (id: string, note?: string) =>
      request<{ requested: boolean }>("POST", `/requests/${id}/conversation/cancel-request`, note ? { note } : {}),
    respondToProposal: (id: string, proposalId: string, body: RespondProposalInput) =>
      request<ChangeProposal>("POST", `/requests/${id}/proposals/${proposalId}/respond`, body),
    /** Venue contact details: the current organiser's own routes. */
    contactRequest: (id: string) => request<BookingContact | null>("GET", `/requests/${id}/contact-request`),
    respondContactRequest: (id: string, body: ContactResponseInput) =>
      request<BookingContact>("POST", `/requests/${id}/contact-request/respond`, body),
    acceptQuote: (id: string) => request<ActivityRequest>("POST", `/requests/${id}/accept-quote`),
    rejectQuote: (id: string, quoteId: string) => request<ActivityRequest>("POST", `/requests/${id}/reject-quote`, { quote_id: quoteId }),
    /** The private organiser and admin conversation, with the change requests. */
    planConversation: (id: string) => request<PlanConversation>("GET", `/requests/${id}/conversation`),
    sendPlanMessage: (id: string, body: string) => request<PlanMessage>("POST", `/requests/${id}/conversation/messages`, { body }),
    suggestChange: (id: string, body: ChangeSuggestionInput) => request<SubmittedChangeSuggestion>("POST", `/requests/${id}/change-suggestions`, body),
    /** W's advice on a change request. None of these changes the request itself. */
    changeCheckModelInput: (suggestionId: string) => request<ChangeCheckModelInput>("GET", `/change-suggestions/${suggestionId}/model-input`),
    submitChangeCheck: (suggestionId: string, body: ChangeCheckSubmit) => request<unknown>("POST", `/change-suggestions/${suggestionId}/check-output`, body),
    failChangeCheck: (suggestionId: string, body: ChangeCheckFailed) => request<unknown>("POST", `/change-suggestions/${suggestionId}/check-failed`, body),
    submitDeviceCheck: (suggestionId: string, body: DeviceCheck) => request<unknown>("POST", `/change-suggestions/${suggestionId}/device-check`, body),
    withdrawSuggestion: (id: string, suggestionId: string) =>
      request<ChangeSuggestion>("POST", `/requests/${id}/change-suggestions/${suggestionId}/withdraw`),
    reviewRequest: (id: string) => request<ActivityRequest>("POST", `/requests/${id}/review`),
    quoteWorkflow: (id: string) => request<QuoteWorkflow>("GET", `/requests/${id}/quote-workflow`),
    requestQuote: (id: string, body: RequestQuoteInput) => request<QuoteRequest>("POST", `/requests/${id}/quote-requests`, body),
    /** Server-built prompt for the cloud quote draft; never reserves quota. */
    quoteDraftModelInput: (id: string) => request<QuoteDraftModelInput>("GET", `/quote-requests/${id}/model-input`),
    submitQuoteDraft: (id: string, body: QuoteDraftSubmit) => request<QuoteDraftGenerationState>("POST", `/quote-requests/${id}/output`, body),
    failQuoteDraft: (id: string, body: QuoteDraftFailed) => request<QuoteDraftGenerationState>("POST", `/quote-requests/${id}/failed`, body),
    /** Sets the plan for the group rather than waiting for a quorum to vote. */
    transferPlanOrganiser: (id: string, userId: string) => request<ActivityRequest>("POST", `/requests/${id}/organiser`, { user_id: userId }),
    decideRequest: (id: string, confirmation: ConfirmPlanInput) =>
      request<{ request: ActivityRequest; decided_by: string }>(
        "POST", `/requests/${id}/decide`, confirmation),
    /** Who has not answered yet, and whether they have already been chased. */
    pendingVoters: (id: string) =>
      request<{
        user_id: string; display_name: string; avatar_url: string | null;
        nudged_at: string | null; nudged_by_name: string | null;
      }[]>("GET", `/requests/${id}/pending`),
    nudge: (id: string, userId: string) =>
      request<{ nudged: string; nudged_at: string | null }>(
        "POST", `/requests/${id}/nudge`, { user_id: userId }),

    /** Copies a past request forward to the same weekday next week. */
    rebook: (id: string) =>
      request<{ request: ActivityRequest; rebooked_from: string }>(
        "POST", `/requests/${id}/rebook`),

    planReviewSettings: () => request<PlanReviewSettings>("GET", "/me/plan-review-settings"),
    updatePlanReviewSettings: (body: PlanReviewSettings) => request<PlanReviewSettings>("PUT", "/me/plan-review-settings", body),

    // ── profile and settings ──────────────────────────────────────────────
    myProfile: () => request<MyProfile>("GET", "/me/profile"),
    updateProfile: (body: Partial<{
      display_name: string; avatar_url: string | null; bio: string | null;
      neighbourhood: string | null; languages: string[]; interests: string[];
      availability: Record<string, unknown>;
    }>) => request<MyProfile>("PATCH", "/me/profile", body),
    publicProfile: (userId: string) =>
      request<Omit<MyProfile, "history" | "no_show_count">>("GET", `/users/${userId}`),
    exportMyData: () => request<Record<string, unknown>>("GET", "/me/export"),
    deleteMyAccount: () =>
      request<{ deleted: true; attendance_retained: true }>("DELETE", "/me"),

    // ── safety ────────────────────────────────────────────────────────────
    report: (body: {
      reported_user_id: string;
      reason: "conduct" | "safety" | "harassment" | "spam" | "impersonation" | "other";
      detail?: string; group_id?: string;
    }) => request<{ id: string; status: string; sla_hours: number }>("POST", "/reports", body),
    myReports: () => request<Record<string, unknown>[]>("GET", "/reports/mine"),
    block: (userId: string) => request<{ blocked: string }>("POST", "/blocks", { user_id: userId }),
    unblock: (userId: string) => request<{ unblocked: string }>("DELETE", `/blocks/${userId}`),
    listBlocks: () => request<{ user_id: string; display_name: string }[]>("GET", "/blocks"),

    connections: () => request<Connection[]>("GET","/social/connections"),
    requestConnection: (id:string) => request<{requested:true}>("PUT",`/social/connections/${id}`),
    acceptConnection: (id:string) => request<{accepted:true}>("POST",`/social/connections/${id}/accept`),
    removeConnection: (id:string) => request<{removed:true}>("DELETE",`/social/connections/${id}`),
    people: (mode: "suggested"|"followers"|"following"="suggested",q="") => request<SocialPerson[]>("GET",`/social/people?mode=${mode}&q=${encodeURIComponent(q)}`),
    socialProfile: (id:string) => request<SocialProfile>("GET",`/social/profile/${id}`),
    follow: (id:string) => request<{following:boolean}>("PUT",`/social/follow/${id}`),
    unfollow: (id:string) => request<{following:boolean}>("DELETE",`/social/follow/${id}`),
    stories: () => request<Story[]>("GET","/social/stories"),
    createStory: (image_url:string,caption:string) => request<Story>("POST","/social/stories",{image_url,caption}),
    deleteStory: (id:string) => request<{deleted:true}>("DELETE",`/social/stories/${id}`),
    uploadPhoto: (mime:string,base64:string) => request<{url:string}>("POST","/social/images",{mime,base64}),
    // ── feed ──────────────────────────────────────────────────────────────
    feed: (params: { kind?: "recap" | "open_event"; limit?: number; before?: string; before_id?: string; scope?: "explore" } = {}) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) q.set(k, String(v));
      }
      const query = q.toString();
      return request<FeedPost[]>("GET", `/feed${query ? `?${query}` : ""}`);
    },
    createPost: (body: {
      kind: "recap" | "open_event"; caption?: string; group_id?: string;
      activity_type?: string; event_at?: string; venue_id?: string; capacity?: number;
      visibility?: "public" | "groups";
      media?: { url: string; width?: number; height?: number }[];
    }) => request<FeedPost>("POST", "/posts", body),
    getPost: (id: string) => request<FeedPost & {
      comments: { id: string; body: string; created_at: string;
                  user_id: string; display_name: string }[];
      interests: { user_id: string; status: string; display_name: string }[];
    }>("GET", `/posts/${id}`),
    deletePost: (id: string) => request<{ deleted: true }>("DELETE", `/posts/${id}`),
    likePost: (id: string) =>
      request<{ liked: boolean; like_count: number }>("POST", `/posts/${id}/like`),
    unlikePost: (id: string) =>
      request<{ liked: boolean; like_count: number }>("DELETE", `/posts/${id}/like`),
    comment: (id: string, body: string) =>
      request<{ id: string; body: string }>("POST", `/posts/${id}/comments`, { body }),
    deleteComment: (postId: string, id: string) =>
      request<{ deleted: true }>("DELETE", `/posts/${postId}/comments/${id}`),
    setInterest: (id: string, status: "interested" | "joined") =>
      request<{ status: string; joined_count: number }>(
        "PUT", `/posts/${id}/interest`, { status }),
    clearInterest: (id: string) =>
      request<{ status: null }>("DELETE", `/posts/${id}/interest`),
    convertEvent: (id: string) =>
      request<{ group: Group; member_count: number }>("POST", `/posts/${id}/convert`),

    // ── chat ──────────────────────────────────────────────────────────────
    // Firestore owns messages in production; these hit the development
    // transport and are only reachable while dev auth is on.
    messages: (groupId: string, opts: { before?: string; limit?: number; ids?: string } = {}) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(opts)) if (v !== undefined) q.set(k, String(v));
      const query = q.toString();
      return request<ChatMessage[]>(
        "GET", `/groups/${groupId}/messages${query ? `?${query}` : ""}`);
    },
    markRead: (groupId: string) =>
      request<{ last_read_at: string }>("PUT", `/groups/${groupId}/read`),
    sendMessage: (groupId: string, body: string, opts: {
      reply_to?: string | null; attachment_url?: string | null; client_nonce?: string;
    } = {}) => request<ChatMessage>("POST", `/groups/${groupId}/messages`, {
      body, ...opts,
    }),
    react: (messageId: string, emoji: string | null) =>
      request<ChatMessage>("PUT", `/messages/${messageId}/reaction`, { emoji }),
    editMessage: (messageId: string, body: string) =>
      request<ChatMessage>("PATCH", `/messages/${messageId}`, { body }),
    deleteMessage: (messageId: string) =>
      request<ChatMessage>("DELETE", `/messages/${messageId}`),
    pinMessage: (messageId: string, pinned: boolean) =>
      request<ChatMessage>("PUT", `/messages/${messageId}/pin`, { pinned }),
    pinned: (groupId: string) =>
      request<ChatMessage[]>("GET", `/groups/${groupId}/pinned`),
    setTyping: (groupId: string, typing: boolean) =>
      request<{ typing: boolean }>("PUT", `/groups/${groupId}/typing`, { typing }),
    typing: (groupId: string) =>
      request<{ user_id: string; display_name: string }[]>(
        "GET", `/groups/${groupId}/typing`),

    // ── search ────────────────────────────────────────────────────────────
    search: (q: string) => request<{
      groups: { id: string; name: string; avatar_url: string | null;
                neighbourhood: string | null; member_count: number }[];
      people: { id: string; display_name: string; avatar_url: string | null;
                wibez_score: number }[];
      posts: { id: string; kind: string; caption: string | null;
               activity_type: string | null; event_at: string | null;
               created_at: string; author_name: string; group_name: string | null }[];
      requests: { id: string; title: string; activity_type: string;
                  status: string; group_name: string }[];
    }>("GET", `/search?q=${encodeURIComponent(q)}`),

    // ── matchmaking (v0.2, behind a flag) ─────────────────────────────────
    matching: {
      quiz: () => request<{
        version: number;
        questions: { id: string; prompt: string; trait: string; low: string; high: string }[];
        answers: Record<string, number>;
        needs_retake: boolean;
      }>("GET", "/matching/quiz"),
      saveQuiz: (answers: Record<string, number>) =>
        request<{ traits: Record<string, number>; quiz_version: number }>(
          "PUT", "/matching/quiz", { answers }),
      pool: () => request<{
        entry: { activity_types: string[]; neighbourhood: string | null;
                 availability: string[]; status: string; joined_at: string } | null;
        eligibility: {
          phone_verified: boolean;
          quiz_done: boolean; no_open_report: boolean;
        };
        blocked_by: string | null;
        pool_size: number;
        min_group_size: number;
      }>("GET", "/matching/pool"),
      join: (body: {
        activity_types: string[]; availability: string[]; neighbourhood?: string | null;
      }) => request<Record<string, unknown>>("POST", "/matching/pool", body),
      leave: () => request<{ left: true }>("DELETE", "/matching/pool"),
    },

    paymentMethods: {
      list: () => request<{ available: boolean; cards: { id: string; brand: string; last4: string; exp_month: number; exp_year: number; is_default: boolean }[] }>("GET", "/wallet/payment-methods"),
      setup: () => request<{ url: string }>("POST", "/wallet/payment-methods/setup"),
      setDefault: (id: string) => request<{ saved: boolean }>("POST", `/wallet/payment-methods/${encodeURIComponent(id)}/default`),
      remove: (id: string) => request<{ deleted: boolean }>("DELETE", `/wallet/payment-methods/${encodeURIComponent(id)}`),
    },
    merchantCheckout: (requestId: string, body: { idempotency_key: string; payment_id?: string }) => request<{ url: string; payment_id: string; checkout_id: string }>("POST", `/requests/${requestId}/checkout`, body),

    cancelMerchantCheckout: (requestId: string, checkoutId: string) => request<{ cancelled: boolean }>("POST", `/requests/${requestId}/checkout/${checkoutId}/cancel`),

    // ── payments ──────────────────────────────────────────────────────────
    // PayNow is a push transfer: the QR is real, confirmation is not automatic.
    paynow: (requestId: string, paymentId?: string) => request<{
      payment_id: string; reference: string; qr_payload: string;
      amount_cents: number; per_head_cents: number; payee: string;
      status: string; confirmation: "manual";
      /** null for an extra cost agreed after the quote was paid: it has no deadline. */
      expires_at: string | null;
    }>("GET", `/requests/${requestId}/paynow${paymentId ? `?payment_id=${encodeURIComponent(paymentId)}` : ""}`),
    markPaid: (requestId: string, note?: string, paymentId?: string) =>
      request<{ id: string; status: string; reference: string; message: string }>(
        "POST", `/requests/${requestId}/paid`, { note, payment_id: paymentId }),
    paymentsFor: (requestId: string) => request<{
      id: string; kind: string; rail: string; amount_cents: number;
      status: string; reference: string | null; created_at: string;
      captured_at: string | null; payer_name: string; user_id: string; collection_mode: "single" | "per_member"; checkout_status: "creating" | "open" | "paid" | "expired" | "failed" | null; checkout_id: string | null;
    }[]>("GET", `/requests/${requestId}/payments`),

    // ── signing in ────────────────────────────────────────────────────────
    // Public: no identity is attached to either of these.
    login: (email: string, password: string) => request<{
      token: string; expires_at: string; user: PrivateUser;
    }>("POST", "/auth/login", { email, password }),
    requestCode: (email: string, purpose: "registration" | "recovery" = "registration") =>
      request<{ sent: true; message: string }>("POST", "/auth/otp/request", { email, purpose }),
    verifyCode: (email: string, code: string) => request<{
      registration_required: true; email: string; signup_ticket: string; message: string;
    }>("POST", "/auth/otp/verify", { email, code, purpose: "registration" }),
    verifyRecoveryCode: (email: string, code: string) => request<{
      recovery_required: true; email: string; recovery_ticket: string; message: string;
    }>("POST", "/auth/otp/verify", { email, code, purpose: "recovery" }),
    verifyFirebaseLink: (id_token: string, purpose: "registration" | "recovery") => request<{
      email: string; message: string; signup_ticket?: string; recovery_ticket?: string;
    }>("POST", "/auth/firebase/verify", { id_token, purpose }),
    resetPassword: (recovery_ticket: string, password: string) => request<{
      reset: true; message: string;
    }>("POST", "/auth/password/reset", { recovery_ticket, password }),
    /** Development only — 404s unless the API has ALLOW_DEV_AUTH set. */
    devUsers: () => request<{
      id: string; display_name: string; email: string | null; role: string;
      local_admin: boolean;
      avatar_url: string | null; wibez_score: number; group_count: number;
    }[]>("GET", "/auth/dev/users"),
    logout: () => request<{ signed_out: true }>("POST", "/auth/logout"),
    logoutEverywhere: () => request<{ revoked: number }>("POST", "/auth/logout-everywhere"),
    sessions: () => request<{
      id: string; user_agent: string | null;
      created_at: string; last_seen_at: string; expires_at: string;
    }[]>("GET", "/auth/sessions"),

    // ── the splitter ──────────────────────────────────────────────────────
    // The ledger is per group and never touches the membership list: somebody
    // who has left still appears, still owes, and the column still sums to zero.
    money: {
      expenses: (groupId: string) => request<ExpenseRow[]>(
        "GET", `/groups/${groupId}/expenses`),
      addExpense: (groupId: string, body: {
        description: string; total_cents: number; split: SplitInput;
        paid_by?: string; request_id?: string; spent_at?: string;
      }) => request<ExpenseDetail>("POST", `/groups/${groupId}/expenses`, body),
      expense: (id: string) => request<ExpenseDetail>("GET", `/expenses/${id}`),
      revise: (id: string, body: {
        description: string; total_cents: number; split: SplitInput; paid_by?: string;
      }) => request<ExpenseDetail>("POST", `/expenses/${id}/revise`, body),
      void: (id: string) => request<Record<string, unknown>>("POST", `/expenses/${id}/void`),

      balances: (groupId: string) => request<{
        simplified: boolean;
        balances: {
          user_id: string; net_cents: number; display_name: string;
          avatar_url: string | null; has_left: boolean;
        }[];
        transfers: { from_user_id: string; to_user_id: string; amount_cents: number; pending_cents?: number; additional_cents?: number }[];
        you: number;
      }>("GET", `/groups/${groupId}/balances`),

      settlements: (groupId: string) => request<SettlementRow[]>(
        "GET", `/groups/${groupId}/settlements`),
      settle: (groupId: string, body: import("./settlement-fx").SettlementCreateInput) => request<SettlementRow>("POST", `/groups/${groupId}/settlements`, body),
      confirmSettlement: (id: string) =>
        request<SettlementRow>("POST", `/settlements/${id}/confirm`),
      disputeSettlement: (id: string, reason?: string) =>
        request<SettlementRow>("POST", `/settlements/${id}/dispute`, { reason }),
      cancelSettlement: (id: string) =>
        request<SettlementRow>("POST", `/settlements/${id}/cancel`),

      /** A QR addressed to another member. WIBEZ is not in this transaction. */
      peerPaynow: (groupId: string, toUserId: string, amountCents: number) => request<{
        qr_payload: string; reference: string; amount_cents: number;
        payee_display_name: string; confirmation: "peer"; intent_id: string; expires_at: string;
      }>("GET", `/groups/${groupId}/settlements/${toUserId}/paynow?amount_cents=${amountCents}`),

      /** Each member pays WIBEZ their own share. Opt-in, never the default. */
      collectPerMember: (requestId: string, options?: {provider:"manual" | "stripe"}) => request<{
        expense_id: string; total_cents: number; payee: string; expires_at: string; confirmation: "manual" | "provider";
        payments: {
          payment_id: string; user_id: string; amount_cents: number;
          reference: string; qr_payload: string | null;
        }[];
      }>("POST", `/requests/${requestId}/collect-per-member`, options),
    },

    payoutProxy: {
      get: () => request<{
        kind: "mobile" | "uen"; value: string;
        display_name: string | null; shared_at: string | null;
      } | null>("GET", "/me/payout-proxy"),
      set: (body: {
        kind: "mobile" | "uen"; value: string; display_name?: string; shared: boolean;
      }) => request<Record<string, unknown>>("PUT", "/me/payout-proxy", body),
      remove: () => request<{ removed: true }>("DELETE", "/me/payout-proxy"),
    },

    // ── the console ───────────────────────────────────────────────────────
    admin: {
      queue: (params: { status?: string; activity_type?: string; group_id?: string; limit?: number } = {}) => {
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) {
          if (v !== undefined) q.set(k, String(v));
        }
        const query = q.toString();
        return request<QueueRow[]>("GET", `/admin/queue${query ? `?${query}` : ""}`);
      },
      summary: () => request<{
        by_status: { status: string; count: number }[];
        median_hours_to_first_touch: number;
      }>("GET", "/admin/queue/summary"),
      requestDetail: (id: string) => request<Record<string, unknown>>("GET", `/admin/requests/${id}`),
      transition: (id: string, to: ActivityRequest["status"], reason?: string) =>
        request<ActivityRequest>("POST", `/admin/requests/${id}/transition`, { to, reason }),
      quote: (id: string, body: {
        quote_request_id: string;
        line_items: LineItem[];
        chosen_window: { start: string; end: string };
        headcount?: number; ttl_hours?: number; deposit_per_head_cents?: number;
      }) => request<Record<string, unknown>>("POST", `/admin/requests/${id}/quote`, body),
      requestContact: (id: string, body: ContactRequestInput) =>
        request<BookingContact>("POST", `/admin/requests/${id}/contact-request`, body),
      useCompanyEmail: (id: string) => request<BookingContact>("POST", `/admin/requests/${id}/contact-request/company-email`, {}),
      sendConversationMessage: (id: string, body: string) =>
        request<PlanMessage>("POST", `/admin/requests/${id}/conversation/messages`, { body }),
      openConversation: (id: string) => request<PlanConversationState>("POST", `/admin/requests/${id}/conversation/open`, {}),
      closeConversation: (id: string) => request<PlanConversationState | null>("POST", `/admin/requests/${id}/conversation/close`, {}),
      approveSuggestion: (suggestionId: string, needsNewPrice?: boolean) =>
        request<SuggestionApproval>("POST", `/admin/change-suggestions/${suggestionId}/approve`,
          needsNewPrice === undefined ? {} : { needs_new_price: needsNewPrice }),
      refuseSuggestion: (suggestionId: string, reason: string) =>
        request<ChangeSuggestion>("POST", `/admin/change-suggestions/${suggestionId}/refuse`, { reason }),
      /** Money owed back. WIBEZ sends none of it: `sendRefund` records a transfer made by hand. */
      refunds: (status: "pending" | "sent" | "cancelled" = "pending") => request<AdminRefund[]>("GET", `/admin/refunds?status=${status}`),
      sendRefund: (refundId: string, body: RefundSendInput = {}) => request<unknown>("POST", `/admin/refunds/${refundId}/send`, body),
      cancelRefund: (refundId: string, note: string) => request<unknown>("POST", `/admin/refunds/${refundId}/cancel`, { note }),
      restoreRefund: (refundId: string) => request<unknown>("POST", `/admin/refunds/${refundId}/restore`, {}),
      bookedAttention: () => request<BookedAttention[]>("GET", "/admin/booked-attention"),
      cancelBooking: (id: string, body: CancelBookingInput) =>
        request<{ cancellation: CancellationBreakdown; refunds: PlanRefund[] }>("POST", `/admin/requests/${id}/cancel-booking`, body),
      settleDeposit: (id: string) => request<unknown>("POST", `/admin/requests/${id}/deposit/settle`, {}),
      createProposal: (id: string, body: CreateProposalInput) => request<ChangeProposal>("POST", `/admin/requests/${id}/proposals`, body),
      withdrawProposal: (id: string, proposalId: string) =>
        request<ChangeProposal>("POST", `/admin/requests/${id}/proposals/${proposalId}/withdraw`, {}),
      book: (id: string, body: { vendor: string; external_ref?: string; confirmation_url?: string; venue_id?: string }) =>
        request<Record<string, unknown>>("POST", `/admin/requests/${id}/book`, body),
      reports: () => request<Record<string, unknown>[]>("GET", "/admin/reports"),
      resolveReport: (id: string, status: "investigating" | "resolved" | "dismissed") =>
        request<Record<string, unknown>>("POST", `/admin/reports/${id}/resolve`, { status }),
      bookings: () => request<Record<string, unknown>[]>("GET", "/admin/bookings"),
      receipts: () => request<Record<string, unknown>[]>("GET", "/admin/receipts"),
      /** Requests that could be one vendor call. */
      bundles: () => request<{
        activity_type: string; day: string; request_count: number; heads: number;
        value_cents: number; top_score: number; neighbourhoods: string[] | null;
        requests: { id: string; group_name: string; heads: number }[];
      }[]>("GET", "/admin/bundles"),
      recordAttendance: (id: string, entries: {
        user_id: string; outcome: "attended" | "no_show" | "excused";
      }[]) => request<{ user_id: string; outcome: string; score: number }[]>(
        "POST", `/admin/requests/${id}/attendance`, { entries }),
      users: (q = "") => request<{
        id: string; display_name: string; email: string | null; avatar_url: string | null;
        role: string; created_at: string; deleted_at: string | null;
        wibez_score: number; attended_count: number; no_show_count: number;
        group_count: number; request_count: number;
        reports_against: number; open_reports: number;
      }[]>("GET", `/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`),
      user: (id: string) => request<Record<string, any>>("GET", `/admin/users/${id}`),
      groups: (q = "") => request<{
        id: string; name: string; kind: string; neighbourhood: string | null;
        created_at: string; archived_at: string | null; created_by_name: string | null;
        member_count: number; request_count: number; booked_count: number;
        last_request_at: string | null; has_open_report: boolean;
      }[]>("GET", `/admin/groups${q ? `?q=${encodeURIComponent(q)}` : ""}`),
      group: (id: string) => request<Record<string, any>>("GET", `/admin/groups/${id}`),
            cronTick: () => request<{
        quotes_expired: number; windows_expired: number; recomputed: number;
      }>("POST", "/admin/cron/tick"),
      payments: (status = "authorized") =>
        request<Record<string, unknown>[]>("GET", `/admin/payments?status=${status}`),
      confirmPayment: (id: string, body: {
        received?: boolean; amount_cents?: number; note?: string;
      } = {}) => request<Record<string, unknown> & { refund_required: boolean }>(
        "POST", `/admin/payments/${id}/confirm`, body),
      /** Payments in one status, grouped by plan, with the amount due and already received. */
      paymentsByRequest: (status = "authorized") =>
        request<AdminPlanPayments[]>("GET", `/admin/payments/by-request?status=${status}`),
      recomputePriority: () =>
        request<{ recomputed: number }>("POST", "/admin/priority/recompute"),
    },
  };
}

export type WibezClient = ReturnType<typeof createClient>;

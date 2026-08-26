/**
 * Typed API client — one place that knows the shape of every endpoint, so the
 * Expo app and the Next console cannot drift from each other or from the API.
 *
 * Transport only. No caching, no state; the callers own that.
 */

import type { Group } from "./schemas/group";
import type { GroupMember } from "./schemas/group-member";
import type { ActivityRequest, CreateActivityRequest, Vote } from "./schemas/activity-request";
import type { PrivateUser, RegisterUser } from "./schemas/user";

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
   * Dev account switcher. Only honoured when the API also has ALLOW_DEV_AUTH
   * set and is not running in production — see `apps/api/src/env.ts`.
   */
  devUserId?: string | null;
  fetch?: typeof globalThis.fetch;
};

export type GroupSummary = Group & {
  my_role: "owner" | "admin" | "member" | "platform_admin";
  member_count: number;
  live_request: Pick<
    ActivityRequest, "id" | "title" | "activity_type" | "status" | "priority_score"
  > | null;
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
  first_touched_at: string | null; group_id: string; group_name: string;
  neighbourhood: string | null; member_count: number; group_reliability: number | null;
  is_bookable: boolean; hours_waiting: number;
};

export type LineItem = { label: string; qty: number; unit_cents: number };

export function createClient(opts: ClientOptions) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const base = opts.baseUrl.replace(/\/$/, "");

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };

    const token = await opts.getToken?.();
    if (token) headers.authorization = `Bearer ${token}`;
    else if (opts.devUserId) headers["x-dev-user-id"] = opts.devUserId;

    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const payload = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
    if (!res.ok || payload.error) {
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

    health: () => request<{ status: string; timestamp: string }>("GET", "/health"),

    // ── identity ──────────────────────────────────────────────────────────
    register: (body: RegisterUser) => request<PrivateUser>("POST", "/auth/register", body),
    me: () => request<PrivateUser & { wibez_score: number | null }>("GET", "/auth/me"),

    // ── groups ────────────────────────────────────────────────────────────
    listGroups: () => request<GroupSummary[]>("GET", "/groups"),
    createGroup: (body: { name: string; neighbourhood?: string; avatar_url?: string }) =>
      request<GroupSummary & { invite: { token: string; expires_at: string } }>(
        "POST", "/groups", body),
    getGroup: (id: string) =>
      request<GroupSummary & { firestore_path: string }>("GET", `/groups/${id}`),
    updateGroup: (id: string, body: Partial<Pick<Group, "name" | "neighbourhood" | "avatar_url" | "host_enabled">>) =>
      request<Group>("PATCH", `/groups/${id}`, body),
    archiveGroup: (id: string) => request<Group>("POST", `/groups/${id}/archive`),
    listMembers: (id: string) => request<MemberWithScore[]>("GET", `/groups/${id}/members`),
    leaveGroup: (id: string) => request<{ left: true }>("DELETE", `/groups/${id}/members/me`),
    muteGroup: (id: string, muted: boolean) =>
      request<GroupMember>("PATCH", `/groups/${id}/members/me`, { notifications_muted: muted }),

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
    createRequest: (groupId: string, body: CreateActivityRequest) =>
      request<ActivityRequest>("POST", `/groups/${groupId}/requests`, body),
    getRequest: (id: string) =>
      request<ActivityRequest & { votes: unknown[]; quote: unknown; booking: unknown }>(
        "GET", `/requests/${id}`),
    vote: (id: string, vote: Vote, windowPrefs: number[] = []) =>
      request<{ request: ActivityRequest }>(
        "PUT", `/requests/${id}/vote`, { vote, window_prefs: windowPrefs }),
    submitRequest: (id: string) =>
      request<{ request: ActivityRequest; priority: unknown }>("POST", `/requests/${id}/submit`),
    cancelRequest: (id: string) => request<ActivityRequest>("POST", `/requests/${id}/cancel`),
    acceptQuote: (id: string) => request<ActivityRequest>("POST", `/requests/${id}/accept-quote`),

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
        line_items: LineItem[];
        chosen_window: { start: string; end: string };
        headcount?: number; ttl_hours?: number;
      }) => request<Record<string, unknown>>("POST", `/admin/requests/${id}/quote`, body),
      book: (id: string, body: { vendor: string; external_ref?: string; venue_id?: string }) =>
        request<Record<string, unknown>>("POST", `/admin/requests/${id}/book`, body),
      reports: () => request<Record<string, unknown>[]>("GET", "/admin/reports"),
      resolveReport: (id: string, status: "investigating" | "resolved" | "dismissed") =>
        request<Record<string, unknown>>("POST", `/admin/reports/${id}/resolve`, { status }),
      bookings: () => request<Record<string, unknown>[]>("GET", "/admin/bookings"),
      recomputePriority: () =>
        request<{ recomputed: number }>("POST", "/admin/priority/recompute"),
    },
  };
}

export type WibezClient = ReturnType<typeof createClient>;

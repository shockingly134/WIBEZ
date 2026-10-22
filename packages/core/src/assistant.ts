import { z } from "zod";
import { CreateActivityRequestSchema } from "./schemas/activity-request";

export const AssistantActionKindSchema = z.enum(["group_message", "plan_create", "plan_update", "calendar_sync", "expense_draft"]);
export const AssistantActionPayloadSchemas = {
  group_message: z.object({ group_id: z.string().uuid(), body: z.string().trim().min(1).max(4000) }).strict(),
  plan_create: z.object({ group_id: z.string().uuid(), plan: CreateActivityRequestSchema }).strict(),
  plan_update: z.object({ request_id: z.string().uuid(), expected_updated_at: z.string().datetime({ offset: true }).optional(), plan: CreateActivityRequestSchema.partial().refine((p) => Object.keys(p).length > 0) }).strict(),
  calendar_sync: z.object({ request_id: z.string().uuid(), expected_updated_at: z.string().datetime({ offset: true }).optional() }).strict(),
  expense_draft: z.object({ group_id: z.string().uuid(), description: z.string().trim().min(1).max(140), total_cents: z.number().int().positive().max(100000000), paid_by: z.string().uuid().optional() }).strict(),
};
export type AssistantActionKind = z.infer<typeof AssistantActionKindSchema>;
export type AssistantReference = { kind: "plan" | "group" | "expense" | "message"; id: string; label: string; group_id?: string };
export type AssistantMessage = { id: string; role: "user" | "assistant"; content: string; references: AssistantReference[]; created_at: string };
export type AssistantAction = { id: string; conversation_id: string | null; kind: AssistantActionKind; payload: Record<string, unknown>; status: "draft" | "processing" | "applied" | "rejected"; revision: number; result: Record<string, unknown> | null; error: string | null; created_at: string };
export type AssistantConversation = { id: string; title: string; created_at: string; updated_at: string };
export type CalendarStatus = { configured: boolean; connected: boolean; calendar: "primary"; connected_at: string | null; error: string | null; identity_ready: boolean; required_email: string | null };
export type AssistantOverview = {
  display_name: string;
  provider: { configured: boolean; model: string };
  upcoming: { id: string; title: string; group_id: string; group_name: string; start: string | null; end: string | null; status: string }[];
  balances: { owed_to_you_cents: number; you_owe_cents: number; pending_confirmation_cents: number };
  groups: { id: string; name: string; host_enabled: boolean }[];
  calendar: CalendarStatus;
  memory_enabled: boolean;
};
export type AssistantThread = { messages: AssistantMessage[]; actions: AssistantAction[]; generating: boolean; generation_error: string | null };
export type AssistantMemory = { id: string; content: string; created_at: string };
export type AssistantRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;
export function createAssistantClient(transport: AssistantRequest) {
  const request = <T>(path: string, init?: RequestInit) => transport<T>(init?.method ?? "GET", path, typeof init?.body === "string" ? JSON.parse(init.body) : undefined);
  const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    overview: () => request<AssistantOverview>("/assistant/overview"),
    conversations: () => request<AssistantConversation[]>("/assistant/conversations"),
    createConversation: (body: { title?: string } = {}) => request<AssistantConversation>("/assistant/conversations", json("POST", body)),
    deleteConversation: (id: string) => request<{ deleted: boolean }>(`/assistant/conversations/${id}`, json("DELETE")),
    messages: (id: string) => request<AssistantThread>(`/assistant/conversations/${id}/messages`),
    send: (id: string, body: { content: string; group_ids?: string[]; client_nonce?: string }) => request<AssistantThread>(`/assistant/conversations/${id}/messages`, json("POST", body)),
    actions: (conversationId?: string) => request<AssistantAction[]>(`/assistant/actions${conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : ""}`),
    createAction: (body: { conversation_id?: string; kind: AssistantActionKind; payload: Record<string, unknown> }) => request<AssistantAction>("/assistant/actions", json("POST", body)),
    updateAction: (id: string, body: { payload: Record<string, unknown>; revision: number }) => request<AssistantAction>(`/assistant/actions/${id}`, json("PATCH", body)),
    approveAction: (id: string, revision: number, acceptConflicts = false) => request<AssistantAction>(`/assistant/actions/${id}/approve`, json("POST", { revision, accept_conflicts: acceptConflicts })),
    rejectAction: (id: string) => request<AssistantAction>(`/assistant/actions/${id}/reject`, json("POST", {})),
    memory: () => request<AssistantMemory[]>("/assistant/memory"),
    remember: (body: { content: string }) => request<AssistantMemory>("/assistant/memory", json("POST", body)),
    forget: (id: string) => request<{ deleted: boolean }>(`/assistant/memory/${id}`, json("DELETE")),
    clearMemory: () => request<{ deleted: boolean }>("/assistant/memory", json("DELETE")),
    settings: () => request<{ memory_enabled: boolean }>("/assistant/settings"),
    updateSettings: (body: { memory_enabled: boolean }) => request<{ memory_enabled: boolean }>("/assistant/settings", json("PUT", body)),
    calendar: {
      status: () => request<CalendarStatus>("/assistant/calendar/status"),
      connect: () => request<{ url: string }>("/assistant/calendar/connect", json("POST", {})),
      disconnect: () => request<{ disconnected: boolean }>("/assistant/calendar", json("DELETE")),
      preview: (body: { request_id: string }) => request<{ start: string; end: string; expected_updated_at: string; busy: { start: string; end: string }[] }>("/assistant/calendar/preview", json("POST", body)),
      sync: (body: { request_id: string; expected_updated_at: string; accept_conflicts?: boolean }) => request<Record<string, unknown>>("/assistant/calendar/sync", json("POST", body)),
      remove: (requestId: string) => request<{ removed: boolean }>(`/assistant/calendar/events/${requestId}`, json("DELETE")),
      conflicts: (body: { start: string; end: string }) => request<{ busy: { start: string; end: string }[] }>("/assistant/calendar/conflicts", json("POST", body)),
    },
  };
}

import { z } from "zod";
import { text } from "./text";

/**
 * Chat message shape and transport contract.
 *
 * Firestore owns messages (ARCHITECTURE §1), but the screens should not know
 * that. Everything the chat UI needs is behind `ChatTransport`, so swapping the
 * development store for Firestore is one file, not a rewrite of the screen.
 */

export const MessageKindSchema = z.enum([
  "text",
  /** Posted by the group's AI host. Always visibly labelled — §5 rule 3. */
  "host",
  /** Status changes and joins. Rendered as a centred note, not a bubble. */
  "system",
]);

/** The set a long-press offers. Small on purpose — a picker is a menu, not a keyboard. */
export const REACTIONS = ["\u2764\ufe0f", "\ud83d\ude02", "\ud83d\udc4d", "\ud83d\udd25", "\ud83d\ude2d", "\ud83c\udf89"] as const;
export type Reaction = (typeof REACTIONS)[number];

export const ReactionTallySchema = z.object({
  emoji: z.string(),
  count: z.number().int().positive(),
  /** Whether the person reading it is one of them. */
  mine: z.boolean(),
});

/** What a reply shows above the bubble: enough to know what is being answered. */
export const ReplyPreviewSchema = z.object({
  id: z.string(),
  author_name: z.string(),
  body: z.string(),
  deleted: z.boolean().default(false),
});

export const ChatMessageSchema = z.object({
  id:         z.string(),
  client_nonce: z.string().nullable().optional(),
  thread_id:  z.string(),
  author_id:  z.string(),
  author_name: z.string(),
  avatar_url: z.string().nullable().optional(),
  body:       z.string(),
  kind:       MessageKindSchema,
  meta:       z.record(z.unknown()).default({}),
  created_at: z.string(),
  reactions: z.array(ReactionTallySchema).default([]),
  /** The message this one answers, flattened so the screen needs no lookup. */
  reply_to: ReplyPreviewSchema.nullable().default(null),
  edited_at: z.string().nullable().default(null),
  /** A deleted message leaves a tombstone: the thread should not silently reshape. */
  deleted: z.boolean().default(false),
  pinned_at: z.string().nullable().default(null),
  attachment_url: z.string().nullable().default(null),
  mentions: z.array(z.string()).default([]),
});

export const SendMessageSchema = z.object({ body: text(4000) });

export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ReactionTally = z.infer<typeof ReactionTallySchema>;
export type ReplyPreview = z.infer<typeof ReplyPreviewSchema>;
export type MessageKind = z.infer<typeof MessageKindSchema>;

/** A message the client has shown but the server has not confirmed yet. */
export type PendingMessage = ChatMessage & { pending: true; failed?: boolean };

export type ChatTransport = {
  /** Oldest-first page of history. `before` is a message id, not a timestamp. */
  history(threadId: string, opts?: { before?: string; limit?: number }): Promise<ChatMessage[]>;
  send(
    threadId: string,
    body: string,
    opts?: { reply_to?: string | null; attachment_url?: string | null; client_nonce?: string },
  ): Promise<ChatMessage>;
  /**
   * Calls back whenever the thread changes. Returns an unsubscribe function.
   * The Firestore implementation is a snapshot listener; the development one
   * polls. The screen cannot tell the difference and should not try.
   */
  subscribe(threadId: string, onChange: (messages: ChatMessage[]) => void, onError?: (error: Error) => void): () => void;
  /** Passing the emoji already on the message clears it — a tap is a toggle. */
  react(messageId: string, emoji: string | null): Promise<ChatMessage>;
  edit(messageId: string, body: string): Promise<ChatMessage>;
  remove(messageId: string): Promise<ChatMessage>;
  /** Passing `false` unpins. Pinned messages are the group's notice board. */
  pin(messageId: string, pinned: boolean): Promise<ChatMessage>;
  /** Heartbeat while someone is typing; the server expires it on its own. */
  setTyping(threadId: string, typing: boolean): Promise<void>;
  /** Who is typing right now, excluding the reader. */
  typing(threadId: string): Promise<{ user_id: string; display_name: string }[]>;
};

/**
 * Extracts @mentions from a draft against the people who could be mentioned.
 *
 * Matched on the longest display name first, so "@Wei Ming" wins over "@Wei"
 * when both are in the group.
 */
export function findMentions(
  body: string,
  members: readonly { id: string; display_name: string }[],
): string[] {
  const byLength = [...members].sort(
    (a, b) => b.display_name.length - a.display_name.length,
  );
  const hit = new Set<string>();
  const lower = body.toLowerCase();
  for (let index = 0; index < lower.length; index++) {
    if (lower[index] !== "@" || (index > 0 && /[\p{L}\p{N}_]/u.test(lower[index - 1]!))) continue;
    const member = byLength.find(m => {
      const name = m.display_name.toLowerCase();
      const tail = lower[index + name.length + 1];
      return lower.startsWith(name, index + 1) && (!tail || !/[\p{L}\p{N}_]/u.test(tail));
    });
    if (member) {
      for (const sameName of byLength.filter(m => m.display_name.toLowerCase() === member.display_name.toLowerCase())) hit.add(sameName.id);
      index += member.display_name.length;
    }
  }
  return [...hit];
}

/** A message the group can still act on. Deleted ones keep their tombstone. */
export function isActionable(m: ChatMessage): boolean {
  return !m.deleted && m.kind !== "system";
}

/**
 * How long an author can still edit. Long enough to fix a typo, short enough
 * that nobody rewrites what a group already replied to.
 */
export const EDIT_WINDOW_MINUTES = 15;

export function withinEditWindow(m: ChatMessage, now = new Date()): boolean {
  return now.getTime() - Date.parse(m.created_at) < EDIT_WINDOW_MINUTES * 60_000;
}

/**
 * Groups consecutive messages from the same author within a few minutes, the
 * way every chat app does: one avatar and one name per burst, not per line.
 */
export function groupMessages(
  messages: readonly ChatMessage[],
  windowMinutes = 5,
): { message: ChatMessage; firstOfBurst: boolean; lastOfBurst: boolean; dayBreak: boolean }[] {
  return messages.map((m, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];

    const sameAuthorAs = (o?: ChatMessage) =>
      Boolean(o) && o!.author_id === m.author_id && o!.kind === m.kind;
    const within = (o?: ChatMessage) =>
      Boolean(o) &&
      Math.abs(Date.parse(m.created_at) - Date.parse(o!.created_at)) < windowMinutes * 60_000;

    const dayBreak =
      !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();

    return {
      message: m,
      dayBreak,
      firstOfBurst: m.kind === "system" || dayBreak || !sameAuthorAs(prev) || !within(prev),
      lastOfBurst: m.kind === "system" || !sameAuthorAs(next) || !within(next),
    };
  });
}

/** "Today" / "Yesterday" / a date, for the separator between days. */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return d.toLocaleDateString("en-SG", { weekday: "long", timeZone: "Asia/Singapore" });
  return d.toLocaleDateString("en-SG", {
    day: "numeric", month: "short",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
    timeZone: "Asia/Singapore",
  });
}

/** Reconcile server acknowledgements by id/nonce, never by identical message text. */
export function mergeMessages(...pages: readonly ChatMessage[][]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const page of pages) for (const message of page) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

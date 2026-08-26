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

export const ChatMessageSchema = z.object({
  id:         z.string(),
  thread_id:  z.string(),
  author_id:  z.string(),
  author_name: z.string(),
  avatar_url: z.string().nullable().optional(),
  body:       z.string(),
  kind:       MessageKindSchema,
  meta:       z.record(z.unknown()).default({}),
  created_at: z.string(),
});

export const SendMessageSchema = z.object({ body: text(4000) });

export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type MessageKind = z.infer<typeof MessageKindSchema>;

/** A message the client has shown but the server has not confirmed yet. */
export type PendingMessage = ChatMessage & { pending: true; failed?: boolean };

export type ChatTransport = {
  /** Oldest-first page of history. `before` is a message id, not a timestamp. */
  history(threadId: string, opts?: { before?: string; limit?: number }): Promise<ChatMessage[]>;
  send(threadId: string, body: string): Promise<ChatMessage>;
  /**
   * Calls back whenever the thread changes. Returns an unsubscribe function.
   * The Firestore implementation is a snapshot listener; the development one
   * polls. The screen cannot tell the difference and should not try.
   */
  subscribe(threadId: string, onChange: (messages: ChatMessage[]) => void): () => void;
};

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

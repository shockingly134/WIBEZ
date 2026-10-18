import { mergeMessages, type ChatMessage, type ChatTransport } from "@wibez/core";
import { api } from "./session";

/** Authenticated PostgreSQL transport. Refreshes every 3 seconds after the previous
 * request completes. Loaded history is revalidated too, so edits, deletes, blocks,
 * reactions and pins propagate without losing earlier pages. */
const POLL_MS = 3_000;
const loaded = new Map<string, Set<string>>();
const remember = (groupId: string, messages: ChatMessage[], subscription: Set<string> | undefined) => {
  if (!subscription || loaded.get(groupId) !== subscription) return;
  for (const message of messages) subscription.add(message.id);
};

export const chat: ChatTransport = {
  async history(groupId, opts = {}) {
    const subscription = loaded.get(groupId);
    const messages = await api.messages(groupId, opts);
    remember(groupId, messages, subscription);
    return messages;
  },
  send: (groupId, body, opts) => api.sendMessage(groupId, body, opts ?? {}),
  react: (messageId, emoji) => api.react(messageId, emoji),
  edit: (messageId, body) => api.editMessage(messageId, body),
  remove: (messageId) => api.deleteMessage(messageId),
  pin: (messageId, pinned) => api.pinMessage(messageId, pinned),
  setTyping: async (groupId, typing) => { await api.setTyping(groupId, typing); },
  typing: (groupId) => api.typing(groupId),
  subscribe(groupId, onChange, onError) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSignature = "";
    const subscription = new Set<string>();
    loaded.set(groupId, subscription);
    const tick = async () => {
      try {
        const recent = await api.messages(groupId, { limit: 80 });
        if (stopped) return;
        const known = loaded.get(groupId) ?? new Set<string>();
        const pages: ChatMessage[][] = [recent];
        let page = recent;
        // Fill a gap after reconnecting, even if more than 80 messages arrived.
        while (known.size && page.length && !page.some(m => known.has(m.id))) {
          page = await api.messages(groupId, { before: page[0]!.id, limit: 200 });
          if (stopped) return;
          pages.push(page);
        }
        const included = new Set(pages.flat().map(m => m.id));
        const previous = [...known].filter(id => !included.has(id));
        for (let i = 0; i < previous.length; i += 200) {
          pages.push(await api.messages(groupId, { ids: previous.slice(i, i + 200).join(",") }));
          if (stopped) return;
        }
        const messages = mergeMessages(...pages);
        remember(groupId, messages, subscription);
        const signature = JSON.stringify(messages);
        // Notify recovery even when content did not change.
        if (signature !== lastSignature) { lastSignature = signature; onChange(messages); }
      } catch (error) {
        if (!stopped) { lastSignature = ""; onError?.(error instanceof Error ? error : new Error("Could not refresh chat")); }
      } finally {
        if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
      }
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); if (loaded.get(groupId) === subscription) loaded.delete(groupId); };
  },
};
export const devChat = chat;
export type { ChatMessage };

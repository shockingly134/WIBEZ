import type { ChatMessage, ChatTransport } from "@wibez/core";
import { api } from "./session";

/**
 * Development chat transport.
 *
 * Firestore owns messages in production. This polls the API's development
 * store so the chat screen is real and usable now; swapping it for a Firestore
 * snapshot listener means replacing this object, not touching the screen.
 *
 * Polling is deliberately conservative — this is scaffolding, not something to
 * optimise. A snapshot listener replaces it, and then the interval is gone.
 */
const POLL_MS = 3_000;

export const devChat: ChatTransport = {
  history: (groupId, opts = {}) => api.messages(groupId, opts),

  send: (groupId, body, opts) => api.sendMessage(groupId, body, opts ?? {}),

  react: (messageId, emoji) => api.react(messageId, emoji),

  edit: (messageId, body) => api.editMessage(messageId, body),
  remove: (messageId) => api.deleteMessage(messageId),
  pin: (messageId, pinned) => api.pinMessage(messageId, pinned),
  setTyping: async (groupId, typing) => { await api.setTyping(groupId, typing); },
  typing: (groupId) => api.typing(groupId),

  subscribe(groupId, onChange) {
    let stopped = false;
    let lastSignature = "";

    const tick = async () => {
      if (stopped) return;
      try {
        const messages = await api.messages(groupId, { limit: 80 });
        // Only wake the screen when something actually changed.
        const signature = `${messages.length}:${messages[messages.length - 1]?.id ?? ""}`;
        if (signature !== lastSignature) {
          lastSignature = signature;
          onChange(messages);
        }
      } catch {
        // A dropped poll is not worth surfacing; the next one will catch up.
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  },
};

/**
 * The Firestore transport lands here in Sprint 1. It has the same three methods
 * and `subscribe` becomes an `onSnapshot` listener, so nothing above this file
 * changes when it does.
 */
export const chat: ChatTransport = devChat;

export type { ChatMessage };

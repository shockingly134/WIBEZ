import type { ChatMessage } from "@wibez/core";

/** The text shown beside the timestamp on a message approved from the W assistant. */
export const ASSISTANT_DRAFT_LABEL = "Drafted with W";
export const ASSISTANT_DRAFT_A11Y = "Drafted with W, the AI assistant, and approved by the sender";

/** True only for messages the API marked as an approved assistant draft. */
export function isAssistantDraft(message: Pick<ChatMessage, "meta" | "deleted">): boolean {
  return !message.deleted && message.meta?.assistant_draft === true;
}

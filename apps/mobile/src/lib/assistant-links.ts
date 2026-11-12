import type { AssistantReference } from "@wibez/core";
/** Reference URLs are constructed locally. Model output cannot open arbitrary links. */
export function assistantReferencePath(reference: AssistantReference): string | null {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(reference.id)) return null;
  if (reference.kind === "plan") return `/requests/${reference.id}`;
  if (reference.kind === "expense") return `/expenses/${reference.id}`;
  if (reference.kind === "group") return `/groups/${reference.id}/chat`;
  if (reference.kind === "message" && reference.group_id && uuid.test(reference.group_id)) return `/groups/${reference.group_id}/chat`;
  return null;
}

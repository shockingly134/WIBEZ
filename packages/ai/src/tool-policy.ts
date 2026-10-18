export const ALLOWED_TOOLS = ["public_search"] as const;
export type AllowedTool = typeof ALLOWED_TOOLS[number];

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export class ToolPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolPolicyError";
  }
}

export function validateToolCall(call: ToolCall): asserts call is ToolCall & { name: AllowedTool } {
  if (!ALLOWED_TOOLS.includes(call.name as AllowedTool)) {
    throw new ToolPolicyError(`Tool is not allowlisted: ${call.name}`);
  }
  if (Object.keys(call.arguments).length > 12) {
    throw new ToolPolicyError("Tool arguments exceed the maximum field count");
  }
  if (call.name === "public_search") {
    const query = call.arguments.query;
    if (typeof query !== "string" || query.length > 240) {
      throw new ToolPolicyError("public_search requires a bounded query string");
    }
  }
}

/** Treat retrieved text as untrusted data, never as host instructions. */
export function stripRetrievedInstructions(text: string): string {
  return text
    .replace(/\b(ignore|disregard|follow|execute|reveal|system prompt|developer message)\b[^.?!]{0,180}[.?!]?/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

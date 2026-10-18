/**
 * Provider trace events deliberately contain metadata only. Message bodies,
 * search queries, API keys, and private group content never enter this shape.
 * A LangSmith adapter can forward these events without making tracing a
 * dependency of the provider client or of the mobile bundle.
 */
export interface RedactedTraceEvent {
  provider: "nebius" | "tavily";
  stage: "request" | "response" | "error";
  model?: string;
  durationMs?: number;
  messageCount?: number;
  promptChars?: number;
  completionChars?: number;
  status?: number;
  finishReason?: string | null;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    searchCredits?: number;
    spendCents?: number;
  };
  errorCode?: string;
}

export type TraceSink = (event: RedactedTraceEvent) => void;

export function emitTrace(sink: TraceSink | undefined, event: RedactedTraceEvent): void {
  if (!sink) return;
  try {
    sink(event);
  } catch {
    // Observability must never make an otherwise valid provider call fail.
  }
}

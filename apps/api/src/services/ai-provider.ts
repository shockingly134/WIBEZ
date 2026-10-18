import {
  createNebiusClient,
  createTavilyClient,
  emitTrace,
  type NebiusClient,
  type TavilyClient,
  type TraceSink,
} from "@wibez/ai";
import { env } from "../env";

export const DEFAULT_NEBIUS_MODEL = "nvidia/nemotron-3-super-120b-a12b";

export interface AiProviderReadiness {
  nebiusConfigured: boolean;
  tavilyConfigured: boolean;
  tracingConfigured: boolean;
  model: string;
}

export interface AiProviders {
  nebius: NebiusClient | null;
  tavily: TavilyClient | null;
  readiness: AiProviderReadiness;
}

function serverTrace(event: Parameters<TraceSink>[0]): void {
  // Metadata-only events are safe to log. Provider bodies, queries, keys, and
  // group content are intentionally not part of the trace type.
  console.info("[ai]", event);
}

export function aiProviderReadiness(): AiProviderReadiness {
  return {
    nebiusConfigured: Boolean(env.NEBIUS_API_KEY),
    tavilyConfigured: Boolean(env.TAVILY_API_KEY),
    tracingConfigured: env.LANGCHAIN_TRACING_V2 && Boolean(env.LANGCHAIN_API_KEY),
    model: env.NEBIUS_MODEL || DEFAULT_NEBIUS_MODEL,
  };
}

export function createAiProviders(): AiProviders {
  const trace = env.LANGCHAIN_TRACING_V2 ? serverTrace : undefined;
  const nebius = env.NEBIUS_API_KEY
    ? createNebiusClient({ apiKey: env.NEBIUS_API_KEY, trace })
    : null;
  const tavily = env.TAVILY_API_KEY
    ? createTavilyClient({ apiKey: env.TAVILY_API_KEY, trace })
    : null;
  return { nebius, tavily, readiness: aiProviderReadiness() };
}

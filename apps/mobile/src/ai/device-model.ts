import type { DeviceModel } from "./router";

/**
 * Asks Chrome whether Gemini Nano is ready. Chrome exposes the Prompt API as a
 * global `LanguageModel`; any other browser (and React Native) has none, which
 * reads as "unavailable". Never throws.
 */

const KNOWN: readonly DeviceModel[] = ["available", "downloadable", "downloading", "unavailable"];

/** Pure: maps whatever the browser said to one of four states. */
export function normalizeAvailability(value: unknown): DeviceModel {
  return typeof value === "string" && (KNOWN as readonly string[]).includes(value) ? (value as DeviceModel) : "unavailable";
}

type PromptApi = { availability?: (options?: unknown) => Promise<unknown> };

export async function deviceModelStatus(scope: { LanguageModel?: PromptApi } = globalThis as never): Promise<DeviceModel> {
  const api = scope.LanguageModel;
  if (!api || typeof api.availability !== "function") return "unavailable";
  try {
    return normalizeAvailability(await api.availability({
      expectedInputs: [{ type: "text", languages: ["en"] }],
      expectedOutputs: [{ type: "text", languages: ["en"] }],
    }));
  } catch {
    return "unavailable";
  }
}

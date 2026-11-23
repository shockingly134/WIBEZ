export type AiFirebaseOptions = { apiKey: string; projectId: string; appId: string };

/** Optional AI-only Firebase project; partial settings must never fall back to a paid project. */
export function resolveAiFirebaseProject(
  raw: { apiKey?: string; projectId?: string; appId?: string }, fallback: AiFirebaseOptions,
): { separate: boolean; options: AiFirebaseOptions } {
  const options = { apiKey: raw.apiKey?.trim() ?? "", projectId: raw.projectId?.trim() ?? "", appId: raw.appId?.trim() ?? "" };
  if (!options.apiKey && !options.projectId && !options.appId) return { separate: false, options: fallback };
  if (!options.apiKey || !options.projectId || !options.appId) {
    throw new Error("AI project configuration is incomplete. Set EXPO_PUBLIC_AI_FIREBASE_API_KEY, EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID and EXPO_PUBLIC_AI_FIREBASE_APP_ID together.");
  }
  const match = options.appId.match(/^1:([0-9]+):web:[a-zA-Z0-9]+$/);
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(options.projectId) || !match) {
    throw new Error("Use the AI project's Firebase web app configuration from Project settings.");
  }
  return { separate: true, options };
}

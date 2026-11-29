/**
 * The switches Remote Config can turn during the hackathon, with safe
 * defaults so the app works before the first fetch (or with none at all).
 * Parsing is pure and clamps every value: a typo in the console must never
 * turn privacy off or make the device budget huge.
 */

export type AiConfig = {
  /** Kill switch for every AI feature. */
  aiEnabled: boolean;
  /** Off sends public tasks to the device or shows "switched off". */
  cloudEnabled: boolean;
  /** Cloud model used by Firebase AI Logic. */
  cloudModel: string;
  /** The stronger cloud model for the booking review (terms and money). */
  reviewModel: string;
  /** Longest prompt, in characters, we give Gemini Nano (limit: 9,216 tokens). */
  deviceCharBudget: number;
  /** Singlish examples put in front of Draft from chat on the device (0 turns them off). */
  draftExamples: number;
};

export const DEVICE_CHAR_BUDGET_MIN = 2_000;
export const DEVICE_CHAR_BUDGET_MAX = 24_000;

export const DEFAULT_AI_CONFIG: AiConfig = {
  aiEnabled: true,
  cloudEnabled: true,
  cloudModel: "gemini-3.5-flash-lite",
  reviewModel: "gemini-3.8-flash",
  deviceCharBudget: 18_000,
  draftExamples: 3,
};

/** The Remote Config keys, exactly as typed in the Firebase console. */
export const REMOTE_KEYS = {
  aiEnabled: "ai_enabled",
  cloudEnabled: "ai_cloud_enabled",
  cloudModel: "ai_cloud_model",
  reviewModel: "ai_review_model",
  deviceCharBudget: "ai_device_char_budget",
  draftExamples: "ai_draft_examples",
} as const;

const MODEL_NAME = /^gemini-[a-z0-9.-]{1,60}$/;
// Known retired Agent Platform IDs must not be revived by cached/published Remote Config.
// https://firebase.google.com/docs/ai-logic/models
const MODEL_REPLACEMENTS: Record<string, string> = {
  "gemini-2.5-flash-lite": "gemini-3.5-flash-lite",
  "gemini-2.5-flash": "gemini-3.8-flash",
  "gemini-2.5-pro": "gemini-3.8-flash",
};
const currentModel = (value: string | undefined, fallback: string) =>
  value && MODEL_NAME.test(value) ? MODEL_REPLACEMENTS[value] ?? value : fallback;

function bool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === "true") return true;
  if (v === "false") return false;
  return fallback;
}

/** Turns raw Remote Config strings into a config; anything odd keeps the default. */
export function parseAiConfig(raw: Partial<Record<keyof typeof REMOTE_KEYS, string>>): AiConfig {
  const d = DEFAULT_AI_CONFIG;
  const model = raw.cloudModel?.trim();
  const reviewModel = raw.reviewModel?.trim();
  const budget = Number(raw.deviceCharBudget);
  const examples = Number(raw.draftExamples);
  return {
    aiEnabled: bool(raw.aiEnabled, d.aiEnabled),
    cloudEnabled: bool(raw.cloudEnabled, d.cloudEnabled),
    cloudModel: currentModel(model, d.cloudModel),
    reviewModel: currentModel(reviewModel, d.reviewModel),
    deviceCharBudget: Number.isFinite(budget) && raw.deviceCharBudget?.trim()
      ? Math.min(DEVICE_CHAR_BUDGET_MAX, Math.max(DEVICE_CHAR_BUDGET_MIN, Math.round(budget)))
      : d.deviceCharBudget,
    draftExamples: Number.isFinite(examples) && raw.draftExamples?.trim()
      ? Math.min(3, Math.max(0, Math.round(examples)))
      : d.draftExamples,
  };
}

import { firebasePublicConfig } from "@wibez/core";
import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { ReCaptchaEnterpriseProvider, ReCaptchaV3Provider, initializeAppCheck } from "firebase/app-check";
import { AgentPlatformBackend, GoogleAIBackend, InferenceMode, getAI, getGenerativeModel, type AI } from "firebase/ai";
import { fetchAndActivate, getRemoteConfig, getValue } from "firebase/remote-config";
import { DEFAULT_AI_CONFIG, REMOTE_KEYS, parseAiConfig, type AiConfig } from "./ai-config";
import { resolveAiFirebaseProject } from "./firebase-ai-project";
import { appCheckDebugEnabled, appCheckDebugToken } from "./dev-flags";
import { MODE, type Mode } from "./router";
import type { Generate } from "./run-task";

/**
 * Firebase AI Logic on the web (desktop Chrome). Metro picks this file for the
 * web build; native builds get `firebase-ai.ts`, which reports "not supported".
 *
 * One SDK, two models: Gemini Nano through Chrome's Prompt API on the device,
 * and Gemini in the cloud through the Gemini Developer API. App Check is
 * enforced for AI Logic, so it is set up before the first call.
 */

// The router's strings must be Firebase's own; this fails to compile if they drift.
const _sameModes: Record<Mode, InferenceMode> = {
  [MODE.ONLY_ON_DEVICE]: InferenceMode.ONLY_ON_DEVICE,
  [MODE.PREFER_ON_DEVICE]: InferenceMode.PREFER_ON_DEVICE,
  [MODE.PREFER_IN_CLOUD]: InferenceMode.PREFER_IN_CLOUD,
  [MODE.ONLY_IN_CLOUD]: InferenceMode.ONLY_IN_CLOUD,
};
void _sameModes;

export const hybridSupported = true;

let app: FirebaseApp | null = null;
let ai: AI | null = null;
let settingsApp: FirebaseApp | null = null;
let separateAiProject = false;
let config: AiConfig = DEFAULT_AI_CONFIG;

function setUpAppCheck(firebaseApp: FirebaseApp) {
  if (appCheckDebugEnabled()) {
    // Prints a debug token in the console; register it under App Check > Manage debug tokens.
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN = appCheckDebugToken(__DEV__, process.env.EXPO_PUBLIC_APPCHECK_DEBUG, (separateAiProject ? process.env.EXPO_PUBLIC_AI_APPCHECK_DEBUG_TOKEN : process.env.EXPO_PUBLIC_APPCHECK_DEBUG_TOKEN));
  }
  const siteKey = (separateAiProject ? process.env.EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY : process.env.EXPO_PUBLIC_RECAPTCHA_SITE_KEY)?.trim();
  if (!siteKey && !appCheckDebugEnabled()) return; // On-device calls still work; cloud calls will be refused.
  const provider = process.env.EXPO_PUBLIC_APPCHECK_PROVIDER === "v3"
    ? new ReCaptchaV3Provider(siteKey ?? "debug")
    : new ReCaptchaEnterpriseProvider(siteKey ?? "debug");
  initializeAppCheck(firebaseApp, { provider, isTokenAutoRefreshEnabled: true });
}

/**
 * Default: the Gemini Developer API (free tier, daily caps; stays free only
 * while the project has no billing account). "agent" = the Agent Platform API,
 * billed to Google Cloud, no free-tier caps.
 */
function pickBackend(setting: string | undefined) {
  return setting === "agent" ? new AgentPlatformBackend() : new GoogleAIBackend();
}

/** Safe to call more than once. Returns the config from Remote Config, or the defaults. */
export async function initHybrid(): Promise<AiConfig> {
  if (!app) {
    // Always preserve the default app for authentication, even when AI starts first.
    settingsApp = getApps().find(existing => existing.name === "[DEFAULT]") ?? initializeApp(firebasePublicConfig);
    const selected = resolveAiFirebaseProject({
      apiKey: process.env.EXPO_PUBLIC_AI_FIREBASE_API_KEY,
      projectId: process.env.EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID,
      appId: process.env.EXPO_PUBLIC_AI_FIREBASE_APP_ID,
    }, firebasePublicConfig);
    separateAiProject = selected.separate;
    const name = `wibez-ai-${selected.options.projectId}`;
    app = selected.separate ? getApps().find(existing => existing.name === name) ?? initializeApp(selected.options, name) : settingsApp;
    setUpAppCheck(app);
    ai = getAI(app, {
      backend: pickBackend(process.env.EXPO_PUBLIC_AI_BACKEND),
      useLimitedUseAppCheckTokens: process.env.EXPO_PUBLIC_APPCHECK_LIMITED_USE === "true",
    });
  }
  let remoteTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rc = getRemoteConfig(settingsApp ?? app);
    rc.settings.fetchTimeoutMillis = 5000;
    rc.settings.minimumFetchIntervalMillis = __DEV__ ? 0 : 5 * 60 * 1000;
    rc.defaultConfig = {
      [REMOTE_KEYS.aiEnabled]: String(DEFAULT_AI_CONFIG.aiEnabled),
      [REMOTE_KEYS.cloudEnabled]: String(DEFAULT_AI_CONFIG.cloudEnabled),
      [REMOTE_KEYS.cloudModel]: DEFAULT_AI_CONFIG.cloudModel,
      [REMOTE_KEYS.reviewModel]: DEFAULT_AI_CONFIG.reviewModel,
      [REMOTE_KEYS.deviceCharBudget]: String(DEFAULT_AI_CONFIG.deviceCharBudget),
      [REMOTE_KEYS.draftExamples]: String(DEFAULT_AI_CONFIG.draftExamples),
    };
    await Promise.race([fetchAndActivate(rc), new Promise<never>((_, reject) => { remoteTimer = setTimeout(() => reject(new Error("Remote Config timed out")), 5000); })]);
    const read = (key: string) => getValue(rc, key).asString();
    config = parseAiConfig({
      aiEnabled: read(REMOTE_KEYS.aiEnabled),
      cloudEnabled: read(REMOTE_KEYS.cloudEnabled),
      cloudModel: read(REMOTE_KEYS.cloudModel),
      reviewModel: read(REMOTE_KEYS.reviewModel),
      deviceCharBudget: read(REMOTE_KEYS.deviceCharBudget),
      draftExamples: read(REMOTE_KEYS.draftExamples),
    });
  } catch {
    // Offline or Remote Config unreachable: keep the safe defaults.
  } finally { if (remoteTimer) clearTimeout(remoteTimer); }
  return config;
}

export const currentAiConfig = () => config;
export const currentAiProject = () => app?.options.projectId ?? firebasePublicConfig.projectId;

function requireAi(): AI {
  if (!ai) throw new Error("Call initHybrid() before using the AI.");
  return ai;
}

function modelFor(mode: Mode, system: string, schema?: object, cloudModel?: string) {
  return getGenerativeModel(requireAi(), {
    mode: mode as InferenceMode,
    inCloudParams: {
      model: cloudModel ?? config.cloudModel,
      systemInstruction: system,
      generationConfig: schema ? { responseMimeType: "application/json", responseSchema: schema as never } : undefined,
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: [{ type: "text", languages: ["en"] }],
        expectedOutputs: [{ type: "text", languages: ["en"] }],
        initialPrompts: [{ role: "system", content: [{ type: "text", value: system }] }],
      },
      promptOptions: schema ? { responseConstraint: schema } : undefined,
    },
  });
}

/** One model call. Says where it actually ran, from Firebase's own `inferenceSource`. */
export const generate: Generate = async ({ mode, system, prompt, schema, cloudModel }) => {
  const result = await modelFor(mode, system, schema, cloudModel).generateContent(prompt);
  const source = result.response.inferenceSource;
  return {
    text: result.response.text(),
    source: source === "on_device" || source === "in_cloud" ? source : mode === MODE.ONLY_ON_DEVICE ? "on_device" : "in_cloud",
  };
};

/**
 * Downloads Gemini Nano. Chrome only allows this after a click, so call it
 * from the "Set up private AI" button. Progress runs from 0 to 1.
 */
export async function setUpDeviceModel(onProgress: (fraction: number) => void): Promise<void> {
  await modelFor(MODE.ONLY_ON_DEVICE, "You are W, WIBEZ's assistant.").initializeDeviceModel(onProgress);
}

import { firebasePublicConfig } from "@wibez/core";
import { DEFAULT_AI_CONFIG, type AiConfig } from "./ai-config";
import type { Generate } from "./run-task";

/**
 * Native builds (iOS, Android). Firebase AI Logic has no React Native SDK, so
 * the hybrid features are web-only for the hackathon; on a phone every task
 * routes to its manual path. The web build uses firebase-ai.web.ts instead.
 */

export const hybridSupported = false;

export async function initHybrid(): Promise<AiConfig> {
  return { ...DEFAULT_AI_CONFIG, aiEnabled: false };
}

export const currentAiConfig = (): AiConfig => ({ ...DEFAULT_AI_CONFIG, aiEnabled: false });

export const generate: Generate = async () => {
  throw new Error("Hybrid AI runs only in the web build.");
};

export async function setUpDeviceModel(_onProgress: (fraction: number) => void): Promise<void> {
  throw new Error("Hybrid AI runs only in the web build.");
}

export const currentAiProject = () => firebasePublicConfig.projectId;

import type { AiConfig } from "./ai-config";
import type { Generate } from "./run-task";
import { MODE } from "./router";

/** Diagnostics deliberately bypass preference routing and never fall back to a device model. */
export async function checkCloudGemini(generate: Generate, config: AiConfig, online: boolean) {
  const route = { kind: "model" as const, mode: MODE.ONLY_IN_CLOUD, reason: "Cloud diagnostic: device inference and fallback are disabled" };
  try {
    if (!online) throw new Error("No internet connection.");
    if (!config.aiEnabled || !config.cloudEnabled) throw new Error("Cloud AI is switched off in Remote Config.");
    const output = await generate({
      mode: MODE.ONLY_IN_CLOUD, cloudModel: config.cloudModel,
      system: "Write one short invitation. Return JSON with one string field named line.",
      prompt: "Invite friends to a karaoke night.",
      schema: { type: "object", properties: { line: { type: "string" } }, required: ["line"] },
    });
    if (output.source !== "in_cloud") throw new Error(`Cloud test failed: Firebase reported ${output.source}.`);
    const value: unknown = JSON.parse(output.text);
    if (!value || typeof value !== "object" || !("line" in value) || typeof value.line !== "string" || !value.line.trim()) {
      throw new Error("Cloud responded, but its answer did not match the test format.");
    }
    return { status: "ok" as const, provider: "firebase_gemini", model: config.cloudModel, source: output.source, route, value: { line: value.line } };
  } catch (error) {
    return { status: "failed" as const, provider: "firebase_gemini", model: config.cloudModel, route,
      error: error instanceof Error ? error.message : "Cloud call failed." };
  }
}

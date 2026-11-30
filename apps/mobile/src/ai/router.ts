import { TASK_DATA_CLASS, isDeviceOnly, type HybridTask } from "@wibez/core";
import type { AiConfig } from "./ai-config";

/**
 * Decides where each AI task runs. Pure: no Firebase import, no clock, so it
 * can be tested over every possible input.
 *
 * Order of the rules:
 *  1. AI switched off in Remote Config: nothing runs.
 *  2. Private or raw-chat data: the device, or nothing. There is no cloud
 *     branch in that path at all.
 *  3. Public data offline: the device if the prompt fits, else wait.
 *  4. Public data too big for the device: the cloud only.
 *  5. Otherwise the task's own mode.
 */

/** The same strings as Firebase's `InferenceMode` (checked in firebase-ai.web.ts). */
export const MODE = {
  ONLY_ON_DEVICE: "only_on_device",
  PREFER_ON_DEVICE: "prefer_on_device",
  PREFER_IN_CLOUD: "prefer_in_cloud",
  ONLY_IN_CLOUD: "only_in_cloud",
} as const;
export type Mode = (typeof MODE)[keyof typeof MODE];

/** What Chrome reports for its on-device model (`LanguageModel.availability()`). */
export type DeviceModel = "available" | "downloadable" | "downloading" | "unavailable";

export type Route =
  | { kind: "model"; mode: Mode; reason: string }
  /** The person fills it in by hand; nothing leaves the device. */
  | { kind: "manual"; reason: string }
  /** The model can be downloaded; show "Set up private AI" (needs a click). */
  | { kind: "needs_setup"; reason: string }
  | { kind: "needs_connection"; reason: string }
  | { kind: "off"; reason: string };

export type RouteInput = {
  task: HybridTask;
  online: boolean;
  device: DeviceModel;
  /** Length of the prompt as it would be sent, in characters. */
  promptChars: number;
  config: Pick<AiConfig, "aiEnabled" | "cloudEnabled" | "deviceCharBudget">;
};

/** Each task's mode when nothing forces another, and why. */
export const TASK_MODE: Record<HybridTask, { mode: Mode; reason: string }> = {
  draft_from_chat: { mode: MODE.ONLY_ON_DEVICE, reason: "Group chat and names never leave this device" },
  fit_check: { mode: MODE.ONLY_ON_DEVICE, reason: "Your limits and note never leave this device" },
  share_note: { mode: MODE.PREFER_ON_DEVICE, reason: "Short public text: free and fast on this device" },
  compose_options: { mode: MODE.PREFER_IN_CLOUD, reason: "Quality matters and search results make a long prompt" },
  refine_options: { mode: MODE.ONLY_IN_CLOUD, reason: "Always over the on-device limit, so falling back would only fail more slowly" },
  limits_from_note: { mode: MODE.ONLY_ON_DEVICE, reason: "Your note never leaves this device; you check the numbers before saving" },
  booking_review: { mode: MODE.ONLY_IN_CLOUD, reason: "Long venue pages and money: the stronger cloud model reads public terms only" },
  quote_draft: { mode: MODE.ONLY_IN_CLOUD, reason: "Cloud AI prepares source-supported prices for admin review from confirmed public booking details" },
  change_precheck: { mode: MODE.ONLY_ON_DEVICE, reason: "Your change is read on this device first" },
  change_check: { mode: MODE.ONLY_IN_CLOUD, reason: "Venue pages are long; cloud AI compares your change with public sources to advise the admin" },
};

export function routeTask({ task, online, device, promptChars, config }: RouteInput): Route {
  if (!config.aiEnabled) return { kind: "off", reason: "AI is switched off for now" };

  const fits = promptChars <= config.deviceCharBudget;

  if (isDeviceOnly(task)) {
    if (!fits) return { kind: "manual", reason: "Too long to read on this device; fill it in yourself" };
    if (device === "available" || device === "downloading") return { kind: "model", ...TASK_MODE[task] };
    if (device === "downloadable") return { kind: "needs_setup", reason: "Set up private AI to do this on your device" };
    return { kind: "manual", reason: "This browser has no on-device model; fill it in yourself" };
  }

  // Public data from here on (TASK_DATA_CLASS[task] === "public").
  // Cloud-only tasks never fall back to the device: the answer would be worse
  // where quality matters most (money, terms, long prompts).
  if (TASK_MODE[task].mode === MODE.ONLY_IN_CLOUD) {
    if (!online) return { kind: "needs_connection", reason: "Needs a connection" };
    if (!config.cloudEnabled) return { kind: "off", reason: "Cloud AI is switched off for now" };
    return { kind: "model", ...TASK_MODE[task] };
  }
  const deviceReady = device === "available" && fits;
  const onDevice = (reason: string): Route => ({ kind: "model", mode: MODE.ONLY_ON_DEVICE, reason });

  if (!online) return deviceReady ? onDevice("Offline, so this runs on your device") : { kind: "needs_connection", reason: "Needs a connection" };
  if (!config.cloudEnabled) return deviceReady ? onDevice("Cloud AI is switched off, so this runs on your device") : { kind: "off", reason: "Cloud AI is switched off for now" };
  if (!fits) return { kind: "model", mode: MODE.ONLY_IN_CLOUD, reason: "Too long for the on-device model" };
  return { kind: "model", ...TASK_MODE[task] };
}

/**
 * Pre-call check, run right before every model call. The route can be wrong
 * (a bad TASK_MODE edit, a retry that passes the wrong mode), so this looks
 * again at the one thing that matters: may this task's data reach the cloud?
 *
 * Decision matrix, followed in this order:
 *
 *   Task data      Requested mode       Device now     Action
 *   ------------   ------------------   ------------   ---------------------------------------
 *   public         any                  any            call with the requested mode
 *   device-only    only_on_device       available      call on the device
 *   device-only    any other mode       available      correct to only_on_device, then call
 *   device-only    any                  not available  stop: no call at all, manual path
 *
 * After the call, run-task.ts still discards a device-only answer that reports
 * in_cloud. That should never fire; it catches an SDK that ignores the mode.
 */
export type CallDecision =
  | { action: "call"; mode: Mode; corrected: boolean }
  | { action: "stop"; reason: string };

export function guardCall({ task, mode, device }: { task: HybridTask; mode: Mode; device: DeviceModel }): CallDecision {
  if (!isDeviceOnly(task)) return { action: "call", mode, corrected: false };
  if (device !== "available") {
    return { action: "stop", reason: device === "downloading" ? "Private AI is still downloading; fill it in yourself" : "No on-device model ready; fill it in yourself" };
  }
  return { action: "call", mode: MODE.ONLY_ON_DEVICE, corrected: mode !== MODE.ONLY_ON_DEVICE };
}

/** True when this route could send data to a cloud model. */
export const mayUseCloud = (route: Route) => route.kind === "model" && route.mode !== MODE.ONLY_ON_DEVICE;

export { TASK_DATA_CLASS };

import { disallowedCloudFields, isDeviceOnly, type HybridTask } from "@wibez/core";
import type { AiConfig } from "./ai-config";
import { appendLedger, ledgerEntry, type InferenceSourceValue, type LedgerEntry, type LedgerSourceValue } from "./ledger";
import { MODE, guardCall, routeTask, type DeviceModel, type Mode, type Route } from "./router";

/**
 * Runs one AI task end to end: route it, call the model, check the answer,
 * record it in the ledger. Platform-neutral: the model call is passed in, so
 * tests use a fake and the web build passes Firebase's.
 *
 * Before any call that may reach the cloud, the task's declared fields must
 * all be on its allow-list (TASK_CLOUD_FIELDS in @wibez/core), or the call is
 * refused and nothing is sent.
 *
 * Model answers are untrusted wherever they run. An answer that fails its
 * schema is retried once on the device; after that, device-only tasks fall
 * back to manual and public tasks get one try in the cloud.
 */

export type Generate = (input: { mode: Mode; system: string; prompt: string; schema?: object; cloudModel?: string }) =>
  Promise<{ text: string; source: InferenceSourceValue }>;

export type RunDeps = {
  generate: Generate;
  config: AiConfig;
  online: boolean;
  device: DeviceModel;
  now?: () => Date;
  record?: (entry: LedgerEntry) => void;
  /** Told when the pre-call check moved a device-only task back to the device. A bug signal. */
  onCorrection?: (info: { task: HybridTask; requested: Mode; used: Mode }) => void;
};

/** The slice of a Zod schema this file needs (mobile does not depend on zod directly). */
export type Parser<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

export type TaskSpec<T> = {
  task: HybridTask;
  system: string;
  prompt: string;
  /** Handed to the model: Chrome `responseConstraint` and cloud `responseSchema`. */
  schema: object;
  /** The Zod twin that checks the answer. */
  parse: Parser<T>;
  /** Names of the fields in `prompt`, for the ledger. Never their values. */
  fieldsSent: string[];
  /** Overrides the config's cloud model for this task (the booking review uses the stronger one). */
  cloudModel?: string;
};

export type RunResult<T> =
  | { status: "ok"; value: T; source: InferenceSourceValue; route: Route }
  /** No model answer: the caller shows the manual path, setup button, or message. */
  | { status: "fallback"; route: Route; error?: string };

export async function runTask<T>(spec: TaskSpec<T>, deps: RunDeps): Promise<RunResult<T>> {
  const now = deps.now ?? (() => new Date());
  const record = deps.record ?? ((e) => appendLedger(e));
  const route = routeTask({ task: spec.task, online: deps.online, device: deps.device, promptChars: spec.prompt.length, config: deps.config });
  let attempts = 0;
  const log = (source: LedgerSourceValue, r: Route = route, cloudAttempted = false) =>
    record(ledgerEntry({ at: now(), task: spec.task, route: r, source, cloudAttempted, fieldsSent: spec.fieldsSent, promptChars: spec.system.length + spec.prompt.length }));

  if (route.kind !== "model") {
    log(null);
    return { status: "fallback", route };
  }

  const attempt = async (requested: Mode) => {
    // Before the call: the decision matrix in router.ts (guardCall).
    const decision = guardCall({ task: spec.task, mode: requested, device: deps.device });
    if (decision.action === "stop") throw new NotReadyError(decision.reason);
    if (decision.corrected) deps.onCorrection?.({ task: spec.task, requested, used: decision.mode });
    // Field check: a call that may reach the cloud sends only the task's allowed fields.
    // A refused call never reaches the model, so it is not an attempt.
    if (decision.mode !== MODE.ONLY_ON_DEVICE && disallowedCloudFields(spec.task, spec.fieldsSent).length) throw new FieldError();
    const attemptedRoute: Route = { kind: "model", mode: decision.mode, reason: route.reason };
    attempts += 1;
    let out: Awaited<ReturnType<Generate>>;
    try {
      out = await deps.generate({ mode: decision.mode, system: spec.system, prompt: spec.prompt, schema: spec.schema, ...(spec.cloudModel ? { cloudModel: spec.cloudModel } : {}) });
    } catch (error) {
      // The SDK cannot tell us whether a failed cloud-capable call sent its input.
      log("unknown", attemptedRoute, decision.mode !== MODE.ONLY_ON_DEVICE);
      throw error;
    }
    // Exposure happened independently of whether we accept the model's answer.
    log(out.source, attemptedRoute);
    // After the call: tripwire. A device-only answer that reports in_cloud is discarded, not used.
    if (isDeviceOnly(spec.task) && out.source !== "on_device") throw new BoundaryError();
    let json: unknown;
    try { json = JSON.parse(out.text); } catch { return { ok: false as const, source: out.source }; }
    const parsed = spec.parse.safeParse(json);
    return parsed.success ? { ok: true as const, value: parsed.data, source: out.source } : { ok: false as const, source: out.source };
  };

  try {
    const first = await attempt(route.mode);
    if (first.ok) return { status: "ok", value: first.value, source: first.source, route };

    const retryMode = isDeviceOnly(spec.task) ? MODE.ONLY_ON_DEVICE : route.mode;
    const second = await attempt(retryMode);
    if (second.ok) return { status: "ok", value: second.value, source: second.source, route };

    if (!isDeviceOnly(spec.task) && deps.online && deps.config.cloudEnabled && route.mode !== MODE.ONLY_IN_CLOUD) {
      const cloudRoute: Route = { kind: "model", mode: MODE.ONLY_IN_CLOUD, reason: "The device answer did not fit the format" };
      const third = await attempt(MODE.ONLY_IN_CLOUD);
      if (third.ok) return { status: "ok", value: third.value, source: third.source, route: cloudRoute };
    }
    const manual: Route = { kind: "manual", reason: "W could not give a usable answer; fill it in yourself" };
    return { status: "fallback", route: manual, error: "unusable_answer" };
  } catch (e) {
    const reason = e instanceof BoundaryError ? "Blocked: private data must stay on this device"
      : e instanceof FieldError ? "Blocked: this would send a field that is not allowed to leave the device"
      : e instanceof NotReadyError ? e.message
      : "W is unavailable right now; fill it in yourself";
    const manual: Route = { kind: "manual", reason };
    if (attempts === 0) log(null, manual);
    return { status: "fallback", route: manual, error: e instanceof BoundaryError ? "boundary" : e instanceof FieldError ? "field_blocked" : e instanceof NotReadyError ? "not_ready" : "model_error" };
  }
}

class BoundaryError extends Error {}
class FieldError extends Error {}
class NotReadyError extends Error {}

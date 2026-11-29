import type { ActivityRequest, QuoteWorkflow } from "@wibez/core";
import { sgInstant, sgParts } from "./format";

export function quoteRequestControls(plan: Pick<ActivityRequest, "status" | "decided_at">, workflow: QuoteWorkflow) {
  const stageAllows = ["queued", "under_review", "info_needed", "held", "quoted"].includes(plan.status);
  const pending = !!workflow.latest && ["preparing", "awaiting_model", "awaiting_admin"].includes(workflow.latest.status);
  return {
    pending,
    initial: !!plan.decided_at && stageAllows && !workflow.latest && workflow.usage.remaining > 0,
    revise: !!plan.decided_at && stageAllows && !!workflow.latest && ["approved", "rejected"].includes(workflow.latest.status)
      && workflow.usage.remaining > 0 && workflow.revisions.remaining > 0,
    resume: !!plan.decided_at && stageAllows && !!workflow.latest && ["preparing", "awaiting_model", "failed"].includes(workflow.latest.status),
  };
}

/** Editable Singapore wall time, independent of the browser/device timezone. */
export function quoteTimeInput(iso: string): string {
  const p = sgParts(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

export function parseQuoteTime(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) throw new Error("Use YYYY-MM-DD HH:mm in Singapore time.");
  const at = sgInstant(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
  const iso = new Date(at).toISOString();
  if (quoteTimeInput(iso) !== value.trim().replace("T", " ")) throw new Error("Enter a valid Singapore date and time.");
  return iso;
}

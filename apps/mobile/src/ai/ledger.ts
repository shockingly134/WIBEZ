import type { HybridTask } from "@wibez/core";
import type { Route } from "./router";

/**
 * "Where W ran": one row per model attempt (or skipped action), kept in this browser only. It records
 * where the model ran and the NAMES of fields that left the device, never
 * their content, so the ledger itself holds nothing private.
 */

export type InferenceSourceValue = "on_device" | "in_cloud";
export type LedgerSourceValue = InferenceSourceValue | "unknown" | null;

export type LedgerEntry = {
  at: string;
  task: HybridTask;
  route: Route["kind"];
  mode: string | null;
  /** From Firebase; unknown when an attempted call threw, null only when no call was made. */
  source: LedgerSourceValue;
  /** A failed cloud-capable call may have sent its input before failing. */
  cloudAttempted?: boolean;
  /** Names only. For an unknown cloud attempt these may have been sent. */
  fieldsSent: string[];
  /** Input characters sent, or possibly sent on an unknown cloud attempt. 0 when device-only. */
  charsSent: number;
};

export const LEDGER_KEY = "wibez.ai_ledger.v1";
export const LEDGER_MAX = 500;

export function ledgerEntry(input: {
  at: Date;
  task: HybridTask;
  route: Route;
  source: LedgerSourceValue;
  cloudAttempted?: boolean;
  fieldsSent: string[];
  promptChars: number;
}): LedgerEntry {
  const cloudAttempted = input.source === "unknown" && input.cloudAttempted === true;
  const inCloud = input.source === "in_cloud" || cloudAttempted;
  return {
    at: input.at.toISOString(),
    task: input.task,
    route: input.route.kind,
    mode: input.route.kind === "model" ? input.route.mode : null,
    source: input.source,
    ...(cloudAttempted ? { cloudAttempted: true } : {}),
    fieldsSent: inCloud ? [...input.fieldsSent] : [],
    charsSent: inCloud ? input.promptChars : 0,
  };
}

export type LedgerTotals = { total: number; onDevice: number; inCloud: number; unknown: number; manual: number; charsSent: number };

export function ledgerTotals(entries: readonly LedgerEntry[]): LedgerTotals {
  return entries.reduce<LedgerTotals>((t, e) => ({
    total: t.total + 1,
    onDevice: t.onDevice + (e.source === "on_device" ? 1 : 0),
    inCloud: t.inCloud + (e.source === "in_cloud" ? 1 : 0),
    unknown: t.unknown + (e.source === "unknown" ? 1 : 0),
    manual: t.manual + (e.source === null ? 1 : 0),
    charsSent: t.charsSent + e.charsSent,
  }), { total: 0, onDevice: 0, inCloud: 0, unknown: 0, manual: 0, charsSent: 0 });
}

type Store = Pick<Storage, "getItem" | "setItem">;

const storage = (): Store | null => {
  try {
    return (globalThis as { localStorage?: Store }).localStorage ?? null;
  } catch {
    return null;
  }
};

export function readLedger(store: Store | null = storage()): LedgerEntry[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(LEDGER_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as LedgerEntry[]) : [];
  } catch {
    return [];
  }
}

/** Newest last; keeps the latest LEDGER_MAX rows. Losing the ledger never breaks the app. */
export function appendLedger(entry: LedgerEntry, store: Store | null = storage()): void {
  try {
    store?.setItem(LEDGER_KEY, JSON.stringify([...readLedger(store), entry].slice(-LEDGER_MAX)));
  } catch {
    // Private window or full storage: the ledger is a convenience, not a record.
  }
}

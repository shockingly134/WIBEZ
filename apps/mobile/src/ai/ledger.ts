import type { HybridTask } from "@wibez/core";
import type { Route } from "./router";

/**
 * "Where W ran": one row per AI action, kept in this browser only. It records
 * where the model ran and the NAMES of fields that left the device, never
 * their content, so the ledger itself holds nothing private.
 */

export type InferenceSourceValue = "on_device" | "in_cloud";

export type LedgerEntry = {
  at: string;
  task: HybridTask;
  route: Route["kind"];
  mode: string | null;
  /** From Firebase `response.inferenceSource`; null when no model ran. */
  source: InferenceSourceValue | null;
  /** Names only, e.g. ["activity", "dates", "budget"]. Empty when on the device. */
  fieldsSent: string[];
  /** Characters sent to the cloud. 0 when on the device. */
  charsSent: number;
};

export const LEDGER_KEY = "wibez.ai_ledger.v1";
export const LEDGER_MAX = 500;

export function ledgerEntry(input: {
  at: Date;
  task: HybridTask;
  route: Route;
  source: InferenceSourceValue | null;
  fieldsSent: string[];
  promptChars: number;
}): LedgerEntry {
  const inCloud = input.source === "in_cloud";
  return {
    at: input.at.toISOString(),
    task: input.task,
    route: input.route.kind,
    mode: input.route.kind === "model" ? input.route.mode : null,
    source: input.source,
    fieldsSent: inCloud ? [...input.fieldsSent] : [],
    charsSent: inCloud ? input.promptChars : 0,
  };
}

export type LedgerTotals = { total: number; onDevice: number; inCloud: number; manual: number; charsSent: number };

export function ledgerTotals(entries: readonly LedgerEntry[]): LedgerTotals {
  return entries.reduce<LedgerTotals>((t, e) => ({
    total: t.total + 1,
    onDevice: t.onDevice + (e.source === "on_device" ? 1 : 0),
    inCloud: t.inCloud + (e.source === "in_cloud" ? 1 : 0),
    manual: t.manual + (e.source === null ? 1 : 0),
    charsSent: t.charsSent + e.charsSent,
  }), { total: 0, onDevice: 0, inCloud: 0, manual: 0, charsSent: 0 });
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

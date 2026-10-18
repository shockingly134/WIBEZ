export const HOST_VERSION = "0.2.0";

export type HostRunState = "queued" | "running" | "succeeded" | "needs_clarification" | "failed";

export interface HostRunIntent {
  runId: string;
  groupId: string;
  planId: string;
  requestedBy: string;
  contextVersion: number;
  idempotencyKey: string;
}

export interface HostRunRecord extends HostRunIntent {
  state: HostRunState;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  errorCode?: string;
}

export type HostRunResult = { state: "succeeded" | "needs_clarification"; output: unknown };

function now(): string { return new Date().toISOString(); }

/**
 * Pure in-memory lifecycle used by the worker and tests. The API/database
 * integration should persist the same transitions before dispatching work.
 * Repeated idempotency keys return the original run rather than starting a
 * second provider call.
 */
export class HostRunLedger {
  private readonly records = new Map<string, HostRunRecord>();

  begin(intent: HostRunIntent): HostRunRecord {
    const existing = this.records.get(intent.idempotencyKey);
    if (existing) return { ...existing };
    const timestamp = now();
    const record: HostRunRecord = {
      ...intent,
      state: "queued",
      attempts: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.records.set(intent.idempotencyKey, record);
    return { ...record };
  }

  claim(idempotencyKey: string): HostRunRecord {
    const record = this.mutable(idempotencyKey);
    if (record.state === "succeeded" || record.state === "needs_clarification") return record;
    if (record.state !== "queued" && record.state !== "failed") throw new Error(`Run is not claimable: ${record.state}`);
    if (record.attempts >= 2) throw new Error("Run retry limit reached");
    record.state = "running";
    record.attempts += 1;
    record.updatedAt = now();
    return { ...record };
  }

  complete(idempotencyKey: string, result: HostRunResult): HostRunRecord {
    const record = this.mutable(idempotencyKey);
    if (record.state === "succeeded" || record.state === "needs_clarification") return record;
    if (record.state !== "running") throw new Error(`Run is not running: ${record.state}`);
    record.state = result.state;
    record.updatedAt = now();
    return { ...record };
  }

  fail(idempotencyKey: string, errorCode: string): HostRunRecord {
    const record = this.mutable(idempotencyKey);
    if (record.state === "succeeded" || record.state === "needs_clarification") return record;
    record.state = "failed";
    record.errorCode = errorCode;
    record.updatedAt = now();
    return { ...record };
  }

  get(idempotencyKey: string): HostRunRecord {
    return { ...this.mutable(idempotencyKey) };
  }

  private mutable(idempotencyKey: string): HostRunRecord {
    const record = this.records.get(idempotencyKey);
    if (!record) throw new Error("Host run not found");
    return record;
  }
}

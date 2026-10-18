import { describe, expect, it } from "vitest";
import { HostRunLedger } from "../host";
import { parseHostOutput } from "../host-output";

describe("host run safety", () => {
  it("deduplicates a repeated trigger and limits retries", () => {
    const ledger = new HostRunLedger();
    const intent = { runId: "run-1", groupId: "group-1", planId: "plan-1", requestedBy: "user-1", contextVersion: 1, idempotencyKey: "request-1" };
    expect(ledger.begin(intent).state).toBe("queued");
    expect(ledger.begin(intent).runId).toBe("run-1");
    expect(ledger.claim(intent.idempotencyKey).attempts).toBe(1);
    ledger.fail(intent.idempotencyKey, "timeout");
    expect(ledger.claim(intent.idempotencyKey).attempts).toBe(2);
    ledger.fail(intent.idempotencyKey, "timeout");
    expect(() => ledger.claim(intent.idempotencyKey)).toThrow("retry limit");
  });

  it("rejects host output without evidence", () => {
    expect(() => parseHostOutput(JSON.stringify({
      status: "ready",
      constraints: {},
      candidates: [
        { title: "Option A", description: "A plan", tradeoffs: [], evidence: [{ sourceUrl: "https://example.com/a", title: "A", checkedAt: "2026-10-18", supports: "A exists", availability: "unknown" }] },
        { title: "Option B", description: "Another plan", tradeoffs: [], evidence: [{ sourceUrl: "https://example.com/b", title: "B", checkedAt: "2026-10-18", supports: "B exists", availability: "unknown" }] },
      ],
      limitations: [],
    }))).not.toThrow();
    expect(() => parseHostOutput(JSON.stringify({
      status: "ready",
      candidates: [
        { title: "Option A", description: "A plan", tradeoffs: [], evidence: [{ sourceUrl: "not-a-url" }] },
        { title: "Option B", description: "Another plan", tradeoffs: [], evidence: [{ sourceUrl: "https://example.com/b", title: "B", checkedAt: "2026-10-18", supports: "B exists", availability: "unknown" }] },
      ],
      limitations: [],
    }))).toThrow("sourceUrl is invalid");
  });
});

export interface BudgetPolicy {
  maxRequests: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  maxSearchCredits: number;
  globalSpendCents: number;
}

export interface UsageCharge {
  inputTokens?: number;
  outputTokens?: number;
  searchCredits?: number;
  spendCents?: number;
}

export interface BudgetSnapshot extends UsageCharge {
  requests: number;
  stopped: boolean;
}

export class BudgetExceededError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`AI budget exceeded: ${reason}`);
    this.name = "BudgetExceededError";
    this.reason = reason;
  }
}

export class BudgetLedger {
  private readonly policy: BudgetPolicy;
  private snapshot: BudgetSnapshot = { requests: 0, stopped: false };

  constructor(policy: BudgetPolicy) {
    this.policy = policy;
  }

  startRequest(): void {
    if (this.snapshot.stopped) throw new BudgetExceededError("disabled");
    if (this.snapshot.requests >= this.policy.maxRequests) {
      this.snapshot.stopped = true;
      throw new BudgetExceededError("request cap");
    }
    this.snapshot.requests += 1;
  }

  record(charge: UsageCharge): BudgetSnapshot {
    const next: BudgetSnapshot = {
      requests: this.snapshot.requests,
      inputTokens: (this.snapshot.inputTokens ?? 0) + (charge.inputTokens ?? 0),
      outputTokens: (this.snapshot.outputTokens ?? 0) + (charge.outputTokens ?? 0),
      searchCredits: (this.snapshot.searchCredits ?? 0) + (charge.searchCredits ?? 0),
      spendCents: (this.snapshot.spendCents ?? 0) + (charge.spendCents ?? 0),
      stopped: this.snapshot.stopped,
    };
    const exceeded = next.inputTokens! > this.policy.maxInputTokens
      || next.outputTokens! > this.policy.maxOutputTokens
      || next.searchCredits! > this.policy.maxSearchCredits
      || next.spendCents! > this.policy.globalSpendCents;
    if (exceeded) next.stopped = true;
    this.snapshot = next;
    if (exceeded) throw new BudgetExceededError("usage or spend cap");
    return this.snapshot;
  }

  disable(): void { this.snapshot.stopped = true; }
  getSnapshot(): BudgetSnapshot { return { ...this.snapshot }; }
}

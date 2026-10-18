import type { ActivityConstraints } from "./constraints";

export interface HostEvidence {
  sourceUrl: string;
  title: string;
  checkedAt: string;
  supports: string;
  availability: "known" | "unknown";
}

export interface CandidatePlan {
  title: string;
  description: string;
  estimatedCostPerPersonCents?: number;
  dateTime?: string;
  location?: string;
  tradeoffs: string[];
  evidence: HostEvidence[];
}

export interface HostOutput {
  status: "ready" | "needs_clarification";
  constraints: ActivityConstraints;
  candidates: CandidatePlan[];
  clarificationQuestion?: string;
  limitations: string[];
}

export class HostOutputValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid host output: ${issues.join("; ")}`);
    this.name = "HostOutputValidationError";
    this.issues = issues;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function string(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateHostOutput(value: unknown): HostOutput {
  const root = record(value);
  const issues: string[] = [];
  if (root.status !== "ready" && root.status !== "needs_clarification") issues.push("status must be ready or needs_clarification");
  if (!Array.isArray(root.candidates)) issues.push("candidates must be an array");
  if (!Array.isArray(root.limitations)) issues.push("limitations must be an array");
  if (root.status === "needs_clarification" && !string(root.clarificationQuestion)) issues.push("clarificationQuestion is required");
  if (root.status === "ready" && Array.isArray(root.candidates) && (root.candidates.length < 2 || root.candidates.length > 3)) {
    issues.push("ready output must contain two or three candidates");
  }

  const candidates: CandidatePlan[] = [];
  for (const [index, candidateValue] of (Array.isArray(root.candidates) ? root.candidates : []).entries()) {
    const candidate = record(candidateValue);
    if (!string(candidate.title)) issues.push(`candidates[${index}].title is required`);
    if (!string(candidate.description)) issues.push(`candidates[${index}].description is required`);
    if (!Array.isArray(candidate.tradeoffs)) issues.push(`candidates[${index}].tradeoffs must be an array`);
    if (!Array.isArray(candidate.evidence)) issues.push(`candidates[${index}].evidence must be an array`);
    const evidence: HostEvidence[] = [];
    for (const [evidenceIndex, evidenceValue] of (Array.isArray(candidate.evidence) ? candidate.evidence : []).entries()) {
      const item = record(evidenceValue);
      if (!string(item.sourceUrl) || !/^https?:\/\//i.test(item.sourceUrl)) issues.push(`candidates[${index}].evidence[${evidenceIndex}].sourceUrl is invalid`);
      if (!string(item.title)) issues.push(`candidates[${index}].evidence[${evidenceIndex}].title is required`);
      if (!string(item.checkedAt)) issues.push(`candidates[${index}].evidence[${evidenceIndex}].checkedAt is required`);
      if (!string(item.supports)) issues.push(`candidates[${index}].evidence[${evidenceIndex}].supports is required`);
      if (item.availability !== "known" && item.availability !== "unknown") issues.push(`candidates[${index}].evidence[${evidenceIndex}].availability must be known or unknown`);
      evidence.push(item as unknown as HostEvidence);
    }
    if (root.status === "ready" && evidence.length === 0) issues.push(`candidates[${index}] must include source evidence`);
    candidates.push({
      title: String(candidate.title ?? ""),
      description: String(candidate.description ?? ""),
      estimatedCostPerPersonCents: typeof candidate.estimatedCostPerPersonCents === "number"
        ? candidate.estimatedCostPerPersonCents : undefined,
      dateTime: string(candidate.dateTime) ? candidate.dateTime : undefined,
      location: string(candidate.location) ? candidate.location : undefined,
      tradeoffs: Array.isArray(candidate.tradeoffs) ? candidate.tradeoffs.filter(string) : [],
      evidence,
    });
  }

  const limitations = Array.isArray(root.limitations) ? root.limitations.filter(string) : [];
  if (issues.length) throw new HostOutputValidationError(issues);
  return {
    status: root.status as HostOutput["status"],
    constraints: (root.constraints && typeof root.constraints === "object" ? root.constraints : {}) as HostOutput["constraints"],
    candidates,
    clarificationQuestion: string(root.clarificationQuestion) ? root.clarificationQuestion : undefined,
    limitations,
  };
}

export function parseHostOutput(json: string): HostOutput {
  try {
    return validateHostOutput(JSON.parse(json));
  } catch (error) {
    if (error instanceof HostOutputValidationError) throw error;
    throw new HostOutputValidationError(["response was not valid JSON"]);
  }
}

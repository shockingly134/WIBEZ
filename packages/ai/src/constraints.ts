export type ConstraintKind = "hard" | "soft" | "unknown";

export interface ActivityConstraints {
  activity?: string;
  location?: string;
  date?: string;
  time?: string;
  budgetPerPersonCents?: number;
  headcount?: number;
  preferences?: string[];
  conflicts?: string[];
  unknowns?: string[];
}

export interface ConstraintField {
  value: string;
  kind: ConstraintKind;
  source: "user" | "chat" | "retrieval";
}

export interface ConstraintExtraction {
  fields: Record<string, ConstraintField>;
  clarificationQuestion?: string;
}

export function buildConstraintPrompt(input: {
  recentContext: string;
  requestedChange?: string;
}): string {
  const change = input.requestedChange ? `\nRequested change: ${input.requestedChange}` : "";
  return [
    "Extract activity-planning constraints from the supplied context.",
    "Return JSON only with fields, conflicts, and unknowns.",
    "Never infer consent, attendance, a booking, availability, or a fact absent from the context.",
    "Mark hard constraints separately from soft preferences and unresolved unknowns.",
    `Recent relevant context:\n${input.recentContext}${change}`,
  ].join("\n\n");
}

export function normalizeConstraints(value: unknown): ActivityConstraints {
  if (!value || typeof value !== "object") return { unknowns: ["The model returned no constraints"] };
  const input = value as Record<string, unknown>;
  const asString = (name: string) => {
    const value = input[name];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
  };
  const asStrings = (name: string) => Array.isArray(input[name])
    ? input[name].filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim())
    : undefined;
  const budget = typeof input.budgetPerPersonCents === "number" && Number.isInteger(input.budgetPerPersonCents)
    ? input.budgetPerPersonCents : undefined;
  const headcount = typeof input.headcount === "number" && Number.isInteger(input.headcount)
    ? input.headcount : undefined;
  return {
    activity: asString("activity"),
    location: asString("location"),
    date: asString("date"),
    time: asString("time"),
    budgetPerPersonCents: budget,
    headcount,
    preferences: asStrings("preferences"),
    conflicts: asStrings("conflicts"),
    unknowns: asStrings("unknowns"),
  };
}

export function needsClarification(constraints: ActivityConstraints): boolean {
  return Boolean(constraints.conflicts?.length || constraints.unknowns?.length);
}

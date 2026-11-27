import type { ChatBrief, ChatBriefModelOutput } from "@wibez/core";

export type EvalFixture = { chat: string; out: ChatBriefModelOutput; expect: Partial<ChatBrief> };

const brief = (o: Partial<ChatBriefModelOutput>): ChatBriefModelOutput =>
  ({ activity_phrase: "", day_phrases: [], headcount_phrase: "", budget_phrase: "", description: "", ...o });

/**
 * Made-up Singlish chats with the phrases a good model should point at and what
 * Draft from chat should make of them. Never real chats (no consent).
 * "Today" is Mon 23 Nov 2026, 10:00 Singapore time.
 */
export const EVAL_NOW = Date.UTC(2026, 10, 23, 2, 0);
export const FIXTURES: EvalFixture[] = [
  { chat: "Ali: eh this sat free?\nMei: sat ok but i broke leh, below $30 can?\nRaj: karaoke anyone? 5 of us right",
    out: brief({ activity_phrase: "karaoke", day_phrases: ["sat"], headcount_phrase: "5 of us", budget_phrase: "below $30" }),
    expect: { activity_type: "karaoke", headcount: 5, budget_cap_cents: 3000, windows: [{ date: "2026-11-28", slot: "evening" }] } },
  { chat: "Jun: ktv tmr night? 6 pax", out: brief({ activity_phrase: "ktv", day_phrases: ["tmr night"], headcount_phrase: "6 pax" }),
    expect: { activity_type: "karaoke", headcount: 6, windows: [{ date: "2026-11-24", slot: "evening" }] } },
  { chat: "Siti: makan this weekend? halal pls", out: brief({ activity_phrase: "makan", day_phrases: ["this weekend"] }),
    expect: { activity_type: "dining", windows: [{ date: "2026-11-28", slot: "evening" }, { date: "2026-11-29", slot: "evening" }] } },
  { chat: "Ben: bouldering sun morning anyone", out: brief({ activity_phrase: "bouldering", day_phrases: ["sun morning"] }),
    expect: { activity_type: "bouldering", windows: [{ date: "2026-11-29", slot: "morning" }] } },
  { chat: "Wei: bowling next fri, under 25 bucks", out: brief({ activity_phrase: "bowling", day_phrases: ["next fri"], budget_phrase: "under 25 bucks" }),
    expect: { activity_type: "bowling", budget_cap_cents: 2500, windows: [{ date: "2026-12-04", slot: "evening" }] } },
  { chat: "Priya: board games at my place? four of us", out: brief({ activity_phrase: "board games", headcount_phrase: "four of us" }),
    expect: { activity_type: "board games", headcount: 4 } },
  { chat: "Hui: supper tonight? $15 max", out: brief({ activity_phrase: "supper", day_phrases: ["tonight"], budget_phrase: "$15 max" }),
    expect: { activity_type: "supper", budget_cap_cents: 1500, windows: [{ date: "2026-11-23", slot: "evening" }] } },
  { chat: "Ken: escape room wed? can lah", out: brief({ activity_phrase: "escape room", day_phrases: ["wed"] }),
    expect: { activity_type: "escape room", windows: [{ date: "2026-11-25", slot: "evening" }] } },
  { chat: "Amir: futsal thurs 8 people", out: brief({ activity_phrase: "futsal", day_phrases: ["thurs"], headcount_phrase: "8 people" }),
    expect: { activity_type: "futsal", headcount: 8 } },
  { chat: "Lin: movie sat afternoon, 3 of us", out: brief({ activity_phrase: "movie", day_phrases: ["sat afternoon"], headcount_phrase: "3 of us" }),
    expect: { activity_type: "movies", headcount: 3, windows: [{ date: "2026-11-28", slot: "afternoon" }] } },
  { chat: "Dev: hotpot fri, S$40 each ok?", out: brief({ activity_phrase: "hotpot", day_phrases: ["fri"], budget_phrase: "S$40 each" }),
    expect: { activity_type: "steamboat", budget_cap_cents: 4000 } },
  { chat: "Zoe: pottery class sat? 2 of us only", out: brief({ activity_phrase: "pottery class", day_phrases: ["sat"], headcount_phrase: "2 of us" }),
    expect: { activity_type: "pottery class", headcount: 2 } },
  { chat: "Tan: picnic east coast sun lunch", out: brief({ activity_phrase: "picnic", day_phrases: ["sun lunch"] }),
    expect: { activity_type: "picnic", windows: [{ date: "2026-11-29", slot: "afternoon" }] } },
  { chat: "Nur: anything also can lah, i free sat", out: brief({ day_phrases: ["sat"] }),
    expect: { activity_type: null, windows: [{ date: "2026-11-28", slot: "evening" }] } },
  { chat: "Raj: let's go bowling", out: brief({ activity_phrase: "laser tag", day_phrases: ["sun"], budget_phrase: "$50" }),
    expect: { activity_type: null, windows: [], budget_cap_cents: null } },
  { chat: "Aisha: pickleball sat morning? 4 pax, cheap cheap below $20", out: brief({ activity_phrase: "pickleball", day_phrases: ["sat morning"], headcount_phrase: "4 pax", budget_phrase: "below $20" }),
    expect: { activity_type: "pickleball", headcount: 4, budget_cap_cents: 2000, windows: [{ date: "2026-11-28", slot: "morning" }] } },
  { chat: "Marcus: arcade tmr after work? 3 of us", out: brief({ activity_phrase: "arcade", day_phrases: ["tmr"], headcount_phrase: "3 of us" }),
    expect: { activity_type: "arcade", headcount: 3, windows: [{ date: "2026-11-24", slot: "evening" }] } },
  { chat: "Fiona: bbq at the chalet next weekend, $25 each can", out: brief({ activity_phrase: "bbq", day_phrases: ["next weekend"], budget_phrase: "$25 each" }),
    expect: { activity_type: "barbecue", budget_cap_cents: 2500, windows: [{ date: "2026-12-05", slot: "evening" }, { date: "2026-12-06", slot: "evening" }] } },
  { chat: "Kumar: mahjong fri late, 4 of us as usual", out: brief({ activity_phrase: "mahjong", day_phrases: ["fri late"], headcount_phrase: "4 of us" }),
    expect: { activity_type: "mahjong", headcount: 4, windows: [{ date: "2026-11-27", slot: "late" }] } },
  { chat: "Grace: museum sun afternoon? free entry also can", out: brief({ activity_phrase: "museum", day_phrases: ["sun afternoon"] }),
    expect: { activity_type: "museum", windows: [{ date: "2026-11-29", slot: "afternoon" }] } },
];

const FIELDS = ["activity_type", "windows", "headcount", "budget_cap_cents"] as const;
export type EvalField = (typeof FIELDS)[number];

/** Per field: right when the expectation names it and it matches, or when neither side has it. */
export function scoreBrief(expected: Partial<ChatBrief>, actual: ChatBrief): Record<EvalField, boolean> {
  const out = {} as Record<EvalField, boolean>;
  for (const f of FIELDS) {
    const want = f in expected ? expected[f] : f === "windows" ? [] : null;
    out[f] = JSON.stringify(want) === JSON.stringify(actual[f]);
  }
  return out;
}

export function toCsv(rows: { fixture: number; model: string; ms: number; valid: boolean; score: Record<EvalField, boolean> }[]): string {
  const head = ["fixture", "model", "ms", "valid_schema", ...FIELDS].join(",");
  return [head, ...rows.map((r) => [r.fixture, r.model, r.ms, r.valid, ...FIELDS.map((f) => r.score[f])].join(","))].join("\n");
}

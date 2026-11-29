import type { ChatBrief, ChatBriefModelOutput, ChatMessage } from "@wibez/core";
import { ACTIVITY_GROUPS, activityKey } from "@/lib/plan-activities";
import { PRESETS, addDays, dayKey, dayOf, slotStart, weekdayOf, type Ymd } from "@/lib/plan-calendar";
import { clampHeadcount, chooseActivity, withOtherText, type ComposerState } from "@/lib/plan-composer";

/**
 * Draft from chat, the pure half. The on-device model only points at phrases;
 * code checks each phrase is really in the chat and turns it into values
 * ("the model points, code computes"). Nothing here touches the network.
 */

export const CHAT_WINDOW_DAYS = 14;
export const CHAT_MAX_MESSAGES = 50;

export const DRAFT_SYSTEM_PROMPT = [
  "You read a Singapore friend group's chat and pull out what they want to do together.",
  "Copy each phrase EXACTLY as written in the chat, including Singlish and typos. Never rewrite, translate or guess.",
  "activity_phrase: the activity they want. day_phrases: words naming days or times (\"sat\", \"next fri night\").",
  "headcount_phrase: how many people (\"5 of us\"). budget_phrase: money per person (\"below $30\").",
  "description: one short line on the vibe, with no names.",
  "Use an empty string, or an empty list, for anything not mentioned.",
].join(" ");

/** "Name: message" lines, oldest first: recent user messages only, cut from the oldest end to fit the budget. */
export function chatTranscript(messages: readonly Pick<ChatMessage, "author_name" | "body" | "kind" | "deleted" | "created_at">[], now: number, maxChars: number): string {
  const since = now - CHAT_WINDOW_DAYS * 86_400_000;
  const lines = messages
    .filter((m) => m.kind === "text" && !m.deleted && Date.parse(m.created_at) >= since && m.body.trim())
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(-CHAT_MAX_MESSAGES)
    .map((m) => `${m.author_name.trim() || "Someone"}: ${m.body.replace(/\s+/g, " ").trim()}`);
  const kept: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (size + line.length + 1 > maxChars) break;
    kept.unshift(line);
    size += line.length + 1;
  }
  return kept.join("\n");
}

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** The phrase as the model returned it, only if it really appears in the chat. */
function inChat(phrase: string, chat: string): string | null {
  const p = norm(phrase);
  return p && norm(chat).includes(p) ? p : null;
}

// ── activity ─────────────────────────────────────────────────────────────────

const CATALOGUE = ACTIVITY_GROUPS.flatMap((g) => g.items);
const SYNONYMS: Record<string, string> = {
  ktv: "karaoke", sing: "karaoke", "k-box": "karaoke", kbox: "karaoke", bowl: "bowling",
  boulder: "bouldering", climb: "bouldering", climbing: "bouldering", makan: "dining", dinner: "dining", eat: "dining",
  lunch: "dining", hawker: "hawker", kopi: "café", cafe: "café", coffee: "café", boardgame: "board games",
  boardgames: "board games", movie: "movies", film: "movies", supper: "supper", bbq: "barbecue", hotpot: "steamboat",
  steamboat: "steamboat", "escape": "escape room", mj: "mahjong", football: "futsal", soccer: "futsal", badminton: "badminton",
  swim: "swimming", cycle: "cycling", hike: "hiking", beach: "beach", picnic: "picnic", arcade: "arcade", museum: "museum",
};

/** A catalogue activity when one fits the phrase, else the phrase itself (2 to 50 characters). */
export function activityFromPhrase(phrase: string): string | null {
  const p = activityKey(phrase);
  if (!p) return null;
  const direct = CATALOGUE.find((a) => p.includes(activityKey(a)));
  if (direct) return direct;
  for (const word of p.split(/[^a-z-]+/)) if (SYNONYMS[word]) return SYNONYMS[word];
  return p.length >= 2 && p.length <= 50 ? p : null;
}

// ── days ─────────────────────────────────────────────────────────────────────

const WEEKDAY_WORDS: [RegExp, number][] = [
  [/\bsun(day)?\b/, 0], [/\bmon(day)?\b/, 1], [/\btue(s|sday)?\b/, 2], [/\bwed(nesday)?\b/, 3],
  [/\bthu(rs|rsday)?\b/, 4], [/\bfri(day)?\b/, 5], [/\bsat(urday)?\b/, 6],
];

export type BriefSlot = "morning" | "afternoon" | "evening" | "late";

function slotOf(p: string): BriefSlot {
  if (/\b(morning|am|brunch|breakfast)\b/.test(p)) return "morning";
  if (/\b(afternoon|lunch|pm)\b/.test(p)) return "afternoon";
  if (/\b(late|supper|midnight)\b/.test(p)) return "late";
  return "evening";
}

/** Day phrases into Singapore dates on or after today. "next" pushes a weekday into the following week. */
export function datesFromPhrase(phrase: string, today: Ymd): { date: string; slot: BriefSlot }[] {
  const p = norm(phrase);
  const slot = slotOf(p);
  const out: Ymd[] = [];
  if (/\b(today|tonight|later)\b/.test(p)) out.push(today);
  if (/\b(tmr|tmrw|tomorrow|tml)\b/.test(p)) out.push(addDays(today, 1));
  if (/\bweekend\b/.test(p)) {
    const toSat = (6 - weekdayOf(today) + 7) % 7;
    const sat = addDays(today, toSat + (/\bnext\b/.test(p) ? 7 : 0));
    out.push(sat, addDays(sat, 1));
  }
  for (const [re, wd] of WEEKDAY_WORDS) {
    if (!re.test(p)) continue;
    let ahead = (wd - weekdayOf(today) + 7) % 7;
    if (/\bnext\b/.test(p)) ahead += ahead === 0 ? 7 : 7;
    out.push(addDays(today, ahead));
  }
  return out.map((d) => ({ date: dayKey(d), slot }));
}

// ── headcount and money ──────────────────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

export function headcountFromPhrase(phrase: string): number | null {
  const p = norm(phrase);
  const digit = p.match(/\b(\d{1,2})\b/);
  const word = Object.entries(NUMBER_WORDS).find(([w]) => new RegExp(`\\b${w}\\b`).test(p));
  const n = digit ? Number(digit[1]) : word ? word[1] : null;
  return n !== null && n >= 2 && n <= 30 ? n : null;
}

/** "$30 each", "below 40", "30 bucks", "S$25.50": the largest amount, as integer cents. */
export function centsFromPhrase(phrase: string): number | null {
  const amounts = [...norm(phrase).matchAll(/(?:s?\$\s?)?(\d{1,4})(?:\.(\d{1,2}))?/g)]
    .map((m) => Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0))
    .filter((c) => c > 0 && c <= 1_000_000);
  return amounts.length ? Math.max(...amounts) : null;
}

/** Removes every member's display name (whole words, any case) from the vibe line. */
export function stripNames(text: string, names: readonly string[]): string {
  let out = text;
  for (const full of names) for (const part of full.split(/\s+/).filter((w) => w.length >= 2)) {
    out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "");
  }
  return out.replace(/\s+([,.!?])/g, "$1").replace(/\s+/g, " ").replace(/^[\s,.;:-]+/, "").trim();
}

/**
 * The model's phrases into a brief. Any phrase that is not in the chat is
 * dropped, so the model can point but never invent.
 */
export function resolveBrief(output: ChatBriefModelOutput, chat: string, now: number, names: readonly string[] = []): ChatBrief {
  const today = dayOf(now);
  const activity = inChat(output.activity_phrase, chat);
  const windows = output.day_phrases
    .map((d) => inChat(d, chat)).filter((d): d is string => d !== null)
    .flatMap((d) => datesFromPhrase(d, today));
  const unique = [...new Map(windows.map((w) => [`${w.date}|${w.slot}`, w])).values()].slice(0, 5);
  const headcount = inChat(output.headcount_phrase, chat);
  const budget = inChat(output.budget_phrase, chat);
  const description = stripNames(output.description, names).slice(0, 200);
  return {
    activity_type: activity ? activityFromPhrase(activity) : null,
    windows: unique,
    headcount: headcount ? headcountFromPhrase(headcount) : null,
    budget_cap_cents: budget ? centsFromPhrase(budget) : null,
    description: description || null,
  };
}

/** The brief, poured into the composer: only fields the chat gave are changed; past times are skipped. */
export function applyBrief(state: ComposerState, brief: ChatBrief, now: number): ComposerState {
  let next = state;
  if (brief.activity_type) {
    next = CATALOGUE.includes(brief.activity_type) ? chooseActivity(next, brief.activity_type) : withOtherText(next, brief.activity_type);
  }
  if (brief.windows.length) {
    const ids = brief.windows.map((w) => {
      const [y, m, d] = w.date.split("-").map(Number);
      const preset = PRESETS.find((p) => p.id === w.slot) ?? PRESETS[2]!;
      return slotStart({ year: y!, month: m!, day: d! }, preset.startMinutes);
    }).filter((t) => t > now).map((t) => new Date(t).toISOString());
    if (ids.length) next = { ...next, selected: [...new Set(ids)].slice(0, 5) };
  }
  if (brief.headcount) next = { ...next, headcount: clampHeadcount(brief.headcount) };
  if (brief.budget_cap_cents) next = { ...next, budget: { kind: "other", text: String(brief.budget_cap_cents / 100) } };
  return next;
}

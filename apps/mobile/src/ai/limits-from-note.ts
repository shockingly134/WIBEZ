import { MAX_PLANNING_BUDGET_CENTS, type LimitsNoteModelOutput } from "@wibez/core";
import { TRAVEL_PRESETS, centsToInput, moneyToCents, type LimitsForm } from "@/lib/planning-limits";
import { centsFromPhrase } from "./draft-from-chat";

/**
 * "Fill from my words", the pure half. The member types their limits as a
 * sentence ("knee still bad, keep it under $25, I only eat halal"). Gemini
 * Nano reads it on the device (limits_from_note is only_on_device) and only
 * points at phrases; code checks each phrase is in the note and computes the
 * value. The form is filled, never saved: the member checks it and presses
 * Save. The note itself is never stored or sent anywhere.
 */

export const LIMITS_SYSTEM_PROMPT = [
  "You help one person fill in their private limits for a group outing in Singapore.",
  "Copy each phrase EXACTLY as written in their note. Never rewrite, translate or guess.",
  "ceiling_phrase: words giving the most they can spend per person (\"under $25\", \"max 40 bucks\").",
  "comfort_phrase: words giving what they'd be comfortable spending, if different (\"ideally $15\").",
  "halal_phrase: words saying they need halal food (\"I only eat halal\"), or \"\".",
  "travel_phrase: words saying how long they will travel (\"30 min max\", \"not more than an hour\").",
  "Use an empty string for anything not mentioned.",
].join(" ");

export const limitsPrompt = (note: string) => `My note: ${note.trim()}`;

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** centsFromPhrase reads at most 4 digits, so "$12000" would become $1200. Such a phrase is skipped instead. */
const money = (phrase: string) => (/\d{5,}/.test(phrase) ? null : centsFromPhrase(phrase));

function inNote(phrase: string, note: string): string | null {
  const p = norm(phrase);
  return p && norm(note).includes(p) ? p : null;
}

const NEGATED_HALAL = /\b(no|not|don't|dont|doesn't|never|no need)\b[^.,;]*\bhalal\b/;

/** "30 min", "half an hour", "1.5 hours", "an hour": minutes, or null. */
export function minutesFromPhrase(phrase: string): number | null {
  const p = norm(phrase);
  if (/\bhalf (an )?hour\b/.test(p)) return 30;
  const hours = p.match(/\b(\d{1,2}(?:\.\d)?)\s*(h|hr|hrs|hour|hours)\b/);
  if (hours) return Math.round(Number(hours[1]) * 60);
  if (/\b(an|one|1) hour\b/.test(p)) return 60;
  const mins = p.match(/\b(\d{1,3})\s*(m|min|mins|minute|minutes)\b/);
  return mins ? Number(mins[1]) : null;
}

/** The longest preset that is not more than they said: a limit is never loosened. */
export function snapTravel(minutes: number): number {
  const fits = TRAVEL_PRESETS.filter((p) => p <= minutes);
  return fits.length ? fits[fits.length - 1]! : TRAVEL_PRESETS[0];
}

export type FilledField = { field: "ceiling" | "comfort" | "halal" | "travelMin"; label: string; phrase: string };
export type NoteLimits = { patch: Partial<LimitsForm>; filled: FilledField[] };

const dollars = (cents: number) => `S$${centsToInput(cents)}`;

/**
 * The model's phrases into a form patch. A phrase that is not in the note is
 * dropped. Halal is only ever switched on, never off, and travel only snaps
 * down, so a misread can tighten a limit but never loosen one.
 */
export function resolveLimits(output: LimitsNoteModelOutput, note: string, form: LimitsForm): NoteLimits {
  const patch: Partial<LimitsForm> = {};
  const filled: FilledField[] = [];

  const ceilingPhrase = inNote(output.ceiling_phrase, note);
  const ceiling = ceilingPhrase ? money(ceilingPhrase) : null;
  if (ceilingPhrase && ceiling !== null && ceiling <= MAX_PLANNING_BUDGET_CENTS) {
    patch.ceiling = centsToInput(ceiling);
    filled.push({ field: "ceiling", label: `Ceiling ${dollars(ceiling)}`, phrase: ceilingPhrase });
  }

  const comfortPhrase = inNote(output.comfort_phrase, note);
  const comfort = comfortPhrase && comfortPhrase !== ceilingPhrase ? money(comfortPhrase) : null;
  const cap = typeof patch.ceiling === "string" ? moneyToCents(patch.ceiling) : moneyToCents(form.ceiling);
  if (comfortPhrase && comfort !== null && comfort <= MAX_PLANNING_BUDGET_CENTS && (typeof cap !== "number" || comfort <= cap)) {
    patch.comfort = centsToInput(comfort);
    filled.push({ field: "comfort", label: `Comfortable ${dollars(comfort)}`, phrase: comfortPhrase });
  }

  const halalPhrase = inNote(output.halal_phrase, note);
  if (halalPhrase && /\b(halal|muslim)\b/.test(halalPhrase) && !NEGATED_HALAL.test(halalPhrase)) {
    patch.halal = true;
    filled.push({ field: "halal", label: "Needs halal food", phrase: halalPhrase });
  }

  const travelPhrase = inNote(output.travel_phrase, note);
  const minutes = travelPhrase ? minutesFromPhrase(travelPhrase) : null;
  if (travelPhrase && minutes !== null && minutes > 0) {
    patch.travelMin = snapTravel(minutes);
    filled.push({ field: "travelMin", label: `Travel up to ${patch.travelMin} min`, phrase: travelPhrase });
  }

  return { patch, filled };
}

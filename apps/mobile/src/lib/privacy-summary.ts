import type { LedgerEntry, LedgerTotals } from "@/ai/ledger";

/**
 * The plain-language summary at the top of You > What left your device.
 * Every line here is a claim about where a person's data goes, so each one is
 * checked against the code (docs/hackathon/HYBRID-INFERENCE-BLUEPRINT.md,
 * section 4) and pinned by privacy-summary.test.ts.
 */

export type PrivacySection = { key: "device" | "confirmed" | "choice" | "saved"; title: string; items: string[] };

export const PRIVACY_SECTIONS: readonly PrivacySection[] = [
  {
    key: "device",
    title: "Read by AI on this phone only",
    items: [
      "Your group chats, when you use Draft from chat",
      "Your private notes about yourself, allergies and food, when you ask Would this work for me?",
      "The words you type into Fill limits from my words. They are never saved or sent.",
    ],
  },
  {
    key: "confirmed",
    title: "Shared with cloud AI after someone confirms",
    items: [
      "Plan options: the activity, dates, headcount and group budget cap the organiser confirmed, plus public web search results",
      "Before we book: the venue's public pages, the date and the headcount",
      "A share note: the option titles, only when this device can't write it",
      "Never sent: who asked, who voted, or who can't afford what",
    ],
  },
  {
    key: "choice",
    title: "Sent to cloud AI only when you choose",
    items: [
      "W Assistant: your message and the chats you pick for it, handled on WIBEZ's server by Nebius",
      "Receipts: read on WIBEZ's server. Google Document AI only if you allow it.",
    ],
  },
  {
    key: "saved",
    title: "Kept by WIBEZ, never sent to a cloud AI",
    items: [
      "Your saved limits: budget, halal and travel time. Other members never see them; WIBEZ's ranking engine uses them only to order the options.",
      "Your calendar's busy times, if you connect it. Never event titles.",
    ],
  },
];

const count = new Intl.NumberFormat("en-SG");
const n = (value: number) => count.format(value);
const plural = (value: number, one: string, many: string) => `${n(value)} ${value === 1 ? one : many}`;

/** One ledger row in plain words: where it ran and, by name only, what left. */
export function entryLine(e: LedgerEntry): string {
  const fields = e.fieldsSent.join(", ") || "public fields";
  if (e.source === "on_device") return "On this device · nothing sent";
  if (e.source === "in_cloud") return `Cloud · sent ${fields} (${plural(e.charsSent, "character", "characters")})`;
  if (e.source === "unknown") {
    // The SDK cannot say whether a failed cloud-capable call sent its input, so never claim it didn't.
    return e.cloudAttempted
      ? `Cloud call failed · may have sent ${fields} (${plural(e.charsSent, "character", "characters")})`
      : "On this device · failed, nothing sent";
  }
  return "Not run · you filled it in";
}

/** The one-sentence summary under the counts, or null when there is nothing yet. */
export function activityLine(t: LedgerTotals): string | null {
  if (t.total === 0) return null;
  const parts = [
    t.onDevice && `${n(t.onDevice)} on this device`,
    t.inCloud && `${n(t.inCloud)} in the cloud`,
    t.unknown && `${n(t.unknown)} failed partway`,
    t.manual && `${n(t.manual)} done by hand`,
  ].filter(Boolean);
  const head = `${plural(t.total, "AI action", "AI actions")} in this browser: ${parts.join(", ")}.`;
  const tail = t.charsSent === 0 ? "Nothing went to the cloud."
    : t.unknown > 0 ? `Up to ${plural(t.charsSent, "character", "characters")} may have gone to the cloud.`
    : `${plural(t.charsSent, "character", "characters")} went to the cloud.`;
  return `${head} ${tail}`;
}

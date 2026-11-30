import type { LedgerEntry, LedgerTotals } from "@/ai/ledger";

/**
 * The plain-language privacy screen: You > What left your device.
 * Every line here is a claim about where a person's data goes, so each one is
 * checked against the code (docs/hackathon/HYBRID-INFERENCE-BLUEPRINT.md,
 * section 4) and pinned by privacy-summary.test.ts.
 */

/** The phone: where private things are read by AI and never leave. */
export const PRIVACY_PHONE = {
  title: "Your phone",
  note: "AI reads these here. They never leave this device.",
  items: [
    "Your group chats, when you use Draft from chat",
    "Your notes about yourself, allergies and food, when you ask Would this work for me?",
    "The words you type into Fill limits from my words",
  ],
} as const;

export type PrivacyBranch = {
  key: "confirmed" | "choice" | "stored";
  /** When this branch is taken: the condition drawn on the connector. */
  when: string;
  /** Where the data goes. */
  to: string;
  toDetail: string;
  items: string[];
};

/** The three ways data leaves the phone, most controlled first. */
export const PRIVACY_BRANCHES: readonly PrivacyBranch[] = [
  {
    key: "confirmed",
    when: "After the organiser confirms",
    to: "Cloud Gemini",
    toDetail: "Google, through Firebase AI Logic",
    items: [
      "Plan options: the activity, dates, headcount and group budget cap the organiser confirmed, plus public web search results",
      "Before we book: the venue's public pages, the date and the headcount",
      "A share note: the option titles, only when this device can't write it",
      "A change request: the time and number you ask for and your note (whatever you write in it), with the plan's venue, activity, time and number and the venue's public pages. W only advises the admin. Where Chrome supports it, W reads it on your device first and passes what it noticed to the admin.",
    ],
  },
  {
    key: "choice",
    when: "Only when you choose",
    to: "W Assistant and receipts",
    toDetail: "Handled on WIBEZ's server",
    items: [
      "W Assistant: your message and the chats you pick for it, answered by Nebius",
      "Receipts: read on WIBEZ's server. Google Document AI only if you allow it.",
    ],
  },
  {
    key: "stored",
    when: "Saved so the app works",
    to: "WIBEZ's server",
    toDetail: "Kept by WIBEZ, not given to cloud AI",
    items: [
      "Your messages, so your group can read them. Cloud AI sees them only through W Assistant, when you pick that chat.",
      "Your saved limits: budget, halal and travel time. Other members never see them; the ranking engine uses them only to order options.",
      "Your calendar's busy times, if you connect it. Never event titles.",
      "Your contact details for a venue, only when you agree for one booking. You and the WIBEZ admin can see them, WIBEZ may give them to that venue, and they are deleted after the event.",
    ],
  },
];

/** Never sent, so nobody has to wonder. */
export const PRIVACY_NEVER: readonly string[] = [
  "Your saved limits, to any cloud AI",
  "Who asked, who voted, or who can't afford what, to any cloud AI",
  "Contact details you give for a venue, to any AI",
  "What you type into Fill limits from my words, anywhere",
  "This activity list: it stays in this browser",
];

export type ActivityShare = { key: "device" | "cloud" | "maybe" | "manual"; label: string; count: number; percent: number };

/**
 * Slices for the activity bar: where this browser's AI actions ran. Percentages
 * use the largest remainder so they always add up to exactly 100.
 */
export function activityShares(t: LedgerTotals): ActivityShare[] {
  if (t.total === 0) return [];
  const raw: Omit<ActivityShare, "percent">[] = [
    { key: "device", label: "On this device", count: t.onDevice },
    { key: "cloud", label: "In the cloud", count: t.inCloud },
    { key: "maybe", label: "Failed partway", count: t.unknown },
    { key: "manual", label: "Done by hand", count: t.manual },
  ];
  const exact = raw.map((r) => (r.count * 100) / t.total);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => [v - floors[i]!, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (left <= 0) break; if (raw[i]!.count > 0) { floors[i]! += 1; left -= 1; } }
  return raw.map((r, i) => ({ ...r, percent: floors[i]! })).filter((r) => r.count > 0);
}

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

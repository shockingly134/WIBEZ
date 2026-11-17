import type { Ionicons } from "@expo/vector-icons";

/**
 * What a plan can be about: the catalogue behind the composer's first step, a
 * search over it, the rules for a free-text activity, and the one place that
 * turns a stored `activity_type` into a label and an icon. The server keeps
 * `activity_type` as free text (up to 50 characters), so any string can arrive
 * from an older plan, the assistant or a member typing their own.
 */

export type IconName = keyof typeof Ionicons.glyphMap;

/** One neutral icon for anything the catalogue does not know. */
export const FALLBACK_ICON: IconName = "sparkles-outline";

/**
 * The first screen's tiles. These strings are what has always been stored, so
 * they must never change: existing plans, filters and the console read them.
 */
export const COMMON_ACTIVITIES = [
  "badminton", "bowling", "karaoke", "dining",
  "bouldering", "futsal", "board games", "kayaking",
] as const;

export type ActivityGroupId = "sports" | "food" | "play" | "out";

export const ACTIVITY_GROUPS: readonly { id: ActivityGroupId; title: string; items: readonly string[] }[] = [
  { id: "sports", title: "Sports", items: [
    "badminton", "futsal", "bouldering", "kayaking", "pickleball", "tennis",
    "basketball", "swimming", "cycling", "hiking", "gym",
  ] },
  { id: "food", title: "Food", items: ["dining", "hawker", "café", "supper", "barbecue", "steamboat"] },
  { id: "play", title: "Play", items: ["bowling", "karaoke", "board games", "arcade", "escape room", "movies", "mahjong"] },
  { id: "out", title: "Out", items: ["picnic", "beach", "museum", "shopping"] },
];

/** Where a good icon exists; everything else gets the fallback rather than a new asset. */
const ICONS: Record<string, IconName> = {
  badminton: "tennisball-outline", bowling: "bowling-ball-outline", karaoke: "mic-outline", dining: "restaurant-outline",
  bouldering: "trail-sign-outline", futsal: "football-outline", "board games": "dice-outline", kayaking: "boat-outline",
  pickleball: "tennisball-outline", tennis: "tennisball-outline", basketball: "basketball-outline", swimming: "water-outline",
  cycling: "bicycle-outline", hiking: "walk-outline", gym: "barbell-outline",
  hawker: "fast-food-outline", cafe: "cafe-outline", supper: "moon-outline", barbecue: "flame-outline",
  arcade: "game-controller-outline", "escape room": "key-outline", movies: "film-outline",
  picnic: "basket-outline", beach: "sunny-outline", museum: "business-outline", shopping: "bag-handle-outline",
};

export const OTHER_MIN = 2;
export const OTHER_MAX = 50;

/** Lower-case, accents folded, runs of spaces collapsed: the key a stored value is looked up by. */
export const activityKey = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const isCommon = (value: string) => (COMMON_ACTIVITIES as readonly string[]).includes(value);
export const isCommonActivity = (value: string | null) => value !== null && isCommon(value);

/** "pickleball" becomes "Pickleball"; only the first letter changes so "TRX class" stays itself. */
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A stored activity as a person reads it. Blank or missing values read as "Activity", never as nothing. */
export function activityLabel(value: string | null | undefined): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text === "" ? "Activity" : capitalise(text);
}

/** The icon for a stored activity: the catalogue's, or the neutral fallback for unknown and free text. */
export function activityIcon(value: string | null | undefined): IconName {
  return ICONS[activityKey(value ?? "")] ?? FALLBACK_ICON;
}

/* ── Search ───────────────────────────────────────────────────────────────── */

export type ActivityGroupResult = { id: ActivityGroupId; title: string; items: string[] };

/**
 * The catalogue narrowed by what was typed, still grouped and in catalogue
 * order. "cafe" finds "café". A blank query returns everything. Groups with no
 * match are left out.
 */
export function searchActivities(query: string): ActivityGroupResult[] {
  const q = activityKey(query);
  return ACTIVITY_GROUPS
    .map((g) => ({
      id: g.id, title: g.title,
      items: g.items.filter((item) => q === "" || activityKey(item).includes(q) || (g.title.toLowerCase() === q)),
    }))
    .filter((g) => g.items.length > 0);
}

export const countResults = (groups: readonly ActivityGroupResult[]) => groups.reduce((n, g) => n + g.items.length, 0);

/** What a screen reader hears after each change to the search box. */
export function resultsAnnouncement(query: string, groups: readonly ActivityGroupResult[]): string {
  const n = countResults(groups);
  if (n === 0) return `No activities match ${query.trim()}. Use Something else to type your own.`;
  return `${n} ${n === 1 ? "activity" : "activities"}`;
}

/* ── Something else ───────────────────────────────────────────────────────── */

export type OtherCheck = { ok: true; value: string } | { ok: false; message: string };

/**
 * A member's own activity. Trimmed, inner spaces collapsed and lower-cased, so
 * what is stored matches the catalogue's style; 2 to 50 characters after that.
 */
export function checkOtherActivity(text: string): OtherCheck {
  const value = text.replace(/\s+/g, " ").trim().toLowerCase();
  if (value.length < OTHER_MIN) return { ok: false, message: `Enter at least ${OTHER_MIN} characters.` };
  if (value.length > OTHER_MAX) return { ok: false, message: `Keep it to ${OTHER_MAX} characters or fewer.` };
  return { ok: true, value };
}

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  HOME_REGION_LABELS, HomeStationSchema, parseDecimalCents,
  type HomeRegion, type PlanningProfile, type PlanningProfileInput, type PriorityFactor, type TravelMode,
} from "@wibez/core";

/**
 * The first-run questions. Everything that is not a pixel lives here so it
 * can be tested: the steps, the draft, validation, and the split between what
 * goes to the account (sealed, read only by you and the ranking engine) and
 * what never leaves this device (address, food notes, your own words).
 */

export const STEPS = ["home", "travel", "spend", "food", "matters", "about"] as const;
export type Step = (typeof STEPS)[number];

export type SpendBand = "under_20" | "20_40" | "40_70" | "70_plus";
export type FoodTag = "halal" | "vegetarian" | "no_pork" | "no_beef" | "allergies" | "none";

export type TravelChoice = "mrt" | "bus" | "drive" | "ride_hail" | "walk" | "cycle";
export type Draft = {
  travelChoices?: TravelChoice[];
  comfortAmount?: string;
  extraPriorities?: string[];
  region: HomeRegion | null;
  station: string;
  /** Stays on this device. */
  address: string;
  travel: TravelMode[];
  /** Stays on this device. */
  travelOther: string;
  spend: SpendBand | null;
  hardLimit: string;
  food: FoodTag[];
  /** Stays on this device. */
  allergies: string;
  matters: PriorityFactor[];
  lateOk: boolean;
  /** Stays on this device. */
  about: string;
};

export const EMPTY_DRAFT: Draft = {
  region: null, station: "", address: "", travel: [], travelOther: "", spend: null, hardLimit: "",
  food: [], allergies: "", matters: [], lateOk: true, about: "",
};

export const REGION_ORDER: readonly HomeRegion[] = ["north_west", "north_east", "central", "south_west", "south_east"];
export const regionLabel = (r: HomeRegion) => HOME_REGION_LABELS[r];

export const TRAVEL_OPTIONS = [
  { value: "mrt", title: "MRT", hint: "", icon: "train-outline", hue: "violet" },
  { value: "bus", title: "Bus", hint: "", icon: "bus-outline", hue: "blue" },
  { value: "drive", title: "Drive", hint: "", icon: "car-sport-outline", hue: "blue" },
  { value: "ride_hail", title: "Grab / taxi", hint: "", icon: "car-outline", hue: "green" },
  { value: "walk", title: "Walking", hint: "", icon: "walk-outline", hue: "green" },
  { value: "cycle", title: "Cycling", hint: "", icon: "bicycle-outline", hue: "brand" },
] as const;
export const EXTRA_PRIORITIES = [
  { value: "new_places", title: "New places", hint: "", icon: "compass-outline", hue: "blue" },
  { value: "outdoors", title: "Fresh air", hint: "", icon: "sunny-outline", hue: "green" },
  { value: "small_groups", title: "Small groups", hint: "", icon: "people-outline", hue: "violet" },
  { value: "accessibility", title: "Easy access", hint: "", icon: "accessibility-outline", hue: "brand" },
] as const;
export function legacyTravel(choices: readonly TravelChoice[]): TravelMode[] {
  return [...new Set(choices.map(v => v === "mrt" || v === "bus" ? "transit" : v === "walk" || v === "cycle" ? "walk_cycle" : v))];
}
export function travelChoicesFrom(modes: readonly TravelMode[]): TravelChoice[] {
  return modes.flatMap((v): TravelChoice[] => v === "transit" ? ["mrt", "bus"] : v === "walk_cycle" ? ["walk", "cycle"] : [v]);
}

/** Comfort is the top of the band; "70 and up" sets no comfort ceiling. */
export const SPEND_OPTIONS: readonly { value: SpendBand; title: string; hint: string; coins: 1 | 2 | 3 | 4; comfortCents: number | null }[] = [
  { value: "under_20", title: "Under $20", hint: "Kopi and kaya", coins: 1, comfortCents: 2000 },
  { value: "20_40", title: "$20 to $40", hint: "Karaoke, bowling", coins: 2, comfortCents: 4000 },
  { value: "40_70", title: "$40 to $70", hint: "Dinner and a show", coins: 3, comfortCents: 7000 },
  { value: "70_plus", title: "$70 and up", hint: "Treat night", coins: 4, comfortCents: null },
];

export const FOOD_OPTIONS: readonly { value: FoodTag; title: string; hint: string; icon: string; hue: "violet" | "blue" | "green" | "brand" }[] = [
  { value: "halal", title: "Halal", hint: "Shared with the planner", icon: "restaurant", hue: "green" },
  { value: "vegetarian", title: "Vegetarian", hint: "Stays on this phone", icon: "leaf", hue: "green" },
  { value: "no_pork", title: "No pork", hint: "Stays on this phone", icon: "close-circle", hue: "brand" },
  { value: "no_beef", title: "No beef", hint: "Stays on this phone", icon: "close-circle", hue: "brand" },
  { value: "allergies", title: "Allergies", hint: "Tell us below", icon: "medkit", hue: "blue" },
  { value: "none", title: "Eat anything", hint: "No limits", icon: "happy", hue: "violet" },
];

export const MATTERS_OPTIONS: readonly { value: PriorityFactor; title: string; hint: string; icon: string; hue: "violet" | "blue" | "green" | "brand" }[] = [
  { value: "budget", title: "Price", hint: "Keep it affordable", icon: "cash", hue: "brand" },
  { value: "travel", title: "Short trip", hint: "Close to home", icon: "navigate", hue: "blue" },
  { value: "time", title: "Home early", hint: "Not too late", icon: "moon", hue: "violet" },
  { value: "workload", title: "Low effort", hint: "Easy to join", icon: "cafe", hue: "green" },
];

export const ABOUT_CHIPS = ["Early riser", "Night owl", "Live music", "Quieter places", "Step-free access", "Budget conscious", "Coffee first", "Outdoor person", "Board games", "New experiences", "Weekend plans", "Small groups"] as const;

export const COPY = {
  home: { title: "Where's home base?", sub: "Find your spot. We’ll take it from here." },
  travel: { title: "How do you usually get to hangouts?", sub: "Pick all that apply." },
  spend: { title: "What's a comfy spend per hangout?", sub: "Your comfortable spend, with room for a little more." },
  food: { title: "Any food needs?", sub: "Pick all that apply." },
  matters: { title: "What matters most when you plan?", sub: "Pick as many as you like." },
  about: { title: "Anything else we should know about you?", sub: "Tell me in your own words. I'll keep it in mind when I check plans for you." },
  station: "Nearest MRT (optional)",
  stationPlaceholder: "Punggol",
  address: "Address (optional)",
  addressPlaceholder: "Blk 123 Punggol Field",
  addressLock: "Your address stays on this phone",
  wordsLock: "Your words stay on this phone",
  other: "Something else…",
  hardLimit: "Hard limit",
  allergies: "Which allergies?",
  lateOk: "Late weeknights are fine",
  skip: "Skip",
  continue: "Continue",
  finish: "Finish",
  saving: "Saving…",
  later: "Do this later",
  picked: (n: number) => (n === 0 ? "" : ` · ${n} picked`),
} as const;

export function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** "Eat anything" clears the others, and picking any other clears it. */
export function toggleFood(list: readonly FoodTag[], value: FoodTag): FoodTag[] {
  if (value === "none") return list.includes("none") ? [] : ["none"];
  return toggle(list.filter((v) => v !== "none"), value);
}

/** The problem with this step, or null when Continue may go ahead. */
export function stepProblem(step: Step, d: Draft): string | null {
  if (step === "home") {
    if (!d.region) return "Choose your home district to continue.";
    if (d.station.trim() && !HomeStationSchema.safeParse(d.station).success) return "Use a station name, like Punggol, not an address.";
  }
  if (step === "spend" && d.hardLimit.trim()) {
    const limit = parseDecimalCents(d.hardLimit.replace(/^\$/, ""));
    if (limit === null) return "Type the limit as a number, like 50.";
    const comfort = d.comfortAmount !== undefined ? parseDecimalCents(d.comfortAmount) : SPEND_OPTIONS.find((o) => o.value === d.spend)?.comfortCents ?? null;
    if (comfort !== null && limit < comfort) return "Your hard limit is below your comfy spend.";
  }
  return null;
}

/** What goes to your account. Address, food notes beyond halal and your own words are not in here. */
export function toProfileInput(d: Draft): PlanningProfileInput {
  if (!d.region) throw new Error("region is required");
  const comfort = d.comfortAmount !== undefined ? parseDecimalCents(d.comfortAmount) : SPEND_OPTIONS.find((o) => o.value === d.spend)?.comfortCents ?? null;
  const limit = d.hardLimit.trim() ? parseDecimalCents(d.hardLimit.replace(/^\$/, "")) : null;
  return {
    region: d.region,
    home_station: d.station.trim() || null,
    travel_modes: d.travelChoices ? legacyTravel(d.travelChoices) : d.travel,
    budget_comfort_cents: comfort,
    budget_limit_cents: limit,
    halal_required: d.food.includes("halal"),
    priorities: d.matters,
    weekday_late_ok: d.lateOk,
  };
}

/** Answers that never leave this device: they help W check plans for you, privately. */
export type DeviceAnswers = { address: string; food: FoodTag[]; allergies: string; travelOther: string; about: string; travelChoices?: TravelChoice[]; comfortAmount?: string; extraPriorities?: string[] };

export function deviceAnswers(d: Draft): DeviceAnswers {
  return { address: d.address.trim(), food: d.food.filter((f) => f !== "halal"), allergies: d.allergies.trim(), travelOther: d.travelOther.trim(), about: d.about.trim(), ...(d.travelChoices ? { travelChoices: d.travelChoices } : {}), ...(d.comfortAmount !== undefined ? { comfortAmount: d.comfortAmount } : {}), ...(d.extraPriorities ? { extraPriorities: d.extraPriorities } : {}) };
}

/** Starts the questions from what you already told us, so editing later picks up where you left off. */
export function draftFrom(profile: PlanningProfile | null, device: DeviceAnswers | null): Draft {
  if (!profile) return { ...EMPTY_DRAFT, ...(device ? { address: device.address, food: device.food, allergies: device.allergies, travelOther: device.travelOther, about: device.about, travelChoices: device.travelChoices, comfortAmount: device.comfortAmount, extraPriorities: device.extraPriorities } : {}) };
  const band = SPEND_OPTIONS.find((o) => o.comfortCents === profile.budget_comfort_cents)?.value ?? null;
  return {
    ...EMPTY_DRAFT,
    region: profile.region,
    station: profile.home_station ?? "",
    travel: [...profile.travel_modes],
    travelChoices: device?.travelChoices ?? travelChoicesFrom(profile.travel_modes),
    comfortAmount: device?.comfortAmount ?? (profile.budget_comfort_cents === null ? undefined : String(profile.budget_comfort_cents / 100)),
    extraPriorities: device?.extraPriorities ?? [],
    spend: band,
    hardLimit: profile.budget_limit_cents === null ? "" : String(profile.budget_limit_cents / 100),
    food: [...(profile.halal_required ? ["halal" as const] : []), ...(device?.food ?? [])],
    matters: [...profile.priorities],
    lateOk: profile.weekday_late_ok,
    address: device?.address ?? "", allergies: device?.allergies ?? "", travelOther: device?.travelOther ?? "", about: device?.about ?? "",
  };
}

// ── this device only ─────────────────────────────────────────────────────────

const deviceKey = (userId: string) => `wibez.me.private.${userId}`;
const doneKey = (userId: string) => `wibez.onboarding.${userId}`;

export async function saveDeviceAnswers(userId: string, a: DeviceAnswers): Promise<void> {
  await AsyncStorage.setItem(deviceKey(userId), JSON.stringify(a));
}

export async function readDeviceAnswers(userId: string): Promise<DeviceAnswers | null> {
  try {
    const raw = await AsyncStorage.getItem(deviceKey(userId));
    return raw ? (JSON.parse(raw) as DeviceAnswers) : null;
  } catch {
    return null;
  }
}

/** "done" after Finish, "later" after Do this later; either way we stop asking on this device. */
export async function markOnboarding(userId: string, state: "done" | "later"): Promise<void> {
  await AsyncStorage.setItem(doneKey(userId), state);
}

export async function onboardingState(userId: string): Promise<"done" | "later" | null> {
  try {
    const v = await AsyncStorage.getItem(doneKey(userId));
    return v === "done" || v === "later" ? v : null;
  } catch {
    return null;
  }
}

/** Ask only when the switch is on, the account has no profile yet, and this device was not told to stop. */
export function shouldAsk(input: { enabled: boolean; profile: PlanningProfile | null | undefined; local: "done" | "later" | null }): boolean {
  return input.enabled && input.profile === null && input.local === null;
}

/**
 * The judge demo: five friends planning a Saturday at Kallang.
 *
 * Every venue is real. Each `source` line is copied from the venue's own page
 * as fetched on 24 Nov 2026 (`CHECKED_AT`), and every price below is read
 * straight off that line, so nothing here is a guess about a real business.
 * Prices change: the booking review re-reads the live page before anyone books.
 *
 * The private limits are the point of the story. Wei Ming never says in the
 * chat that $31 is too much; Aisha only says the food must be halal; Arun lives
 * at the far west end of the East-West line. The ranking has to work around all
 * three without telling anyone why.
 *
 * Pure data and pure helpers: no database access, so it can be tested alone.
 */

export const CHECKED_AT = "2026-11-24T04:00:00.000Z";
export const GROUP_NAME = "Kallang Saturday crew";

export type DemoMemberKey = "priya" | "aisha" | "weiming" | "arun" | "jiahui";

export type DemoMember = {
  key: DemoMemberKey;
  displayName: string;
  emailLocal: string;
  bio: string;
  neighbourhood: string;
  /**
   * The account-wide planning profile (first-run questions). null = no answers
   * yet, so this account sees the six questions on first sign-in.
   */
  profile: null | {
    region: "south_west" | "north_west" | "central" | "north_east" | "south_east";
    home_station: string;
    travel_modes: ("transit" | "drive" | "ride_hail" | "walk_cycle")[];
    budget_comfort_cents: number;
    budget_limit_cents: number;
    halal_required: boolean;
    priorities: ("budget" | "travel" | "time" | "workload")[];
    weekday_late_ok: boolean;
  };
};

/** Priya is the judge's account: she owns the group and asked W for the options. */
export const MEMBERS: readonly DemoMember[] = [
  {
    key: "priya", displayName: "Priya Nair", emailLocal: "priya", neighbourhood: "Tampines",
    bio: "Group organiser. Will make a spreadsheet if you let me.",
    profile: null,
  },
  {
    key: "aisha", displayName: "Aisha Rahman", emailLocal: "aisha", neighbourhood: "Bedok",
    bio: "Hotpot over everything.",
    profile: {
      region: "south_east", home_station: "Bedok", travel_modes: ["transit"],
      budget_comfort_cents: 3500, budget_limit_cents: 5000, halal_required: true,
      priorities: ["time"], weekday_late_ok: true,
    },
  },
  {
    key: "weiming", displayName: "Wei Ming Tan", emailLocal: "weiming", neighbourhood: "Clementi",
    bio: "Final year at NUS. Free most weekends, broke most weekends.",
    profile: {
      region: "south_west", home_station: "Clementi", travel_modes: ["transit", "walk_cycle"],
      budget_comfort_cents: 2000, budget_limit_cents: 3000, halal_required: false,
      priorities: ["budget"], weekday_late_ok: true,
    },
  },
  {
    key: "arun", displayName: "Arun Kumar", emailLocal: "arun", neighbourhood: "Joo Koon",
    bio: "Back from a work posting in Penang. Lives at the end of the green line.",
    profile: {
      region: "south_west", home_station: "Joo Koon", travel_modes: ["transit"],
      budget_comfort_cents: 4000, budget_limit_cents: 6000, halal_required: false,
      priorities: ["travel"], weekday_late_ok: false,
    },
  },
  {
    key: "jiahui", displayName: "Jia Hui Lim", emailLocal: "jiahui", neighbourhood: "Punggol",
    bio: "Karaoke queen. Taking requests.",
    profile: {
      region: "north_east", home_station: "Punggol", travel_modes: ["transit", "ride_hail"],
      budget_comfort_cents: 4000, budget_limit_cents: 7000, halal_required: false,
      priorities: ["time"], weekday_late_ok: true,
    },
  },
];

export type DemoOption = {
  title: string;
  activity_type: string;
  venue_name: string;
  area: string | null;
  /** Per head, integer cents, read off `source`. Both null when the page prices per room. */
  price_min_cents: number | null;
  price_max_cents: number | null;
  /** Quoted from the page, or null when the page gives no hours. */
  hours_snippet: string | null;
  source_url: string;
  /** Page title plus the verbatim lines the prices and facts come from. */
  source: string;
  why_it_fits: string;
};

export const OPTIONS: readonly DemoOption[] = [
  {
    title: "Bouldering at Climb Central Kallang",
    activity_type: "bouldering",
    venue_name: "Climb Central The Kallang",
    area: "Kallang",
    // Entry pass 31.40; with the 9.00 shoes and harness set, 40.40.
    price_min_cents: 3140,
    price_max_cents: 4040,
    hours_snippet: "Sat, Sun, Public Holidays: 9am - 9pm",
    source_url: "https://www.climbcentral.sg/entry-rates-updated",
    source: "Entry Rates | Climb Central. ADULT Entry Pass (Kallang/Funan) 31.40. Shoes + Harness Set 9.00. All prices in SGD and inclusive of GST. Kallang Wave Mall, 1 Stadium Place, #B1-01, Singapore 397628.",
    why_it_fits: "Climbing came up twice in the chat, and it is a short walk from Stadium MRT.",
  },
  {
    title: "Karaoke at Teo Heng KTV",
    activity_type: "karaoke",
    venue_name: "Teo Heng KTV Kallang Wave Mall",
    area: "Kallang",
    // Charged per room per hour, not per head, so there is no per-head price to show.
    price_min_cents: null,
    price_max_cents: null,
    hours_snippet: "Saturday & Holiday Eve: 12pm - 2am",
    source_url: "https://ktvteoheng.com.sg/",
    source: "Teo Heng KTV. Medium Room (6 pax) $15.00 happy hour (12pm-7pm), $22.00 after 7pm, per room per hour, inclusive of GST. Feel free to bring your own food and beverage.",
    why_it_fits: "Jia Hui asked for karaoke, the room is shared so the cost splits five ways, and you can bring your own food.",
  },
  {
    title: "Halal grill and hotpot at Seoul Garden",
    activity_type: "buffet",
    venue_name: "Seoul Garden",
    area: null,
    // Weekend adult Regular 34.90++ to Supreme 47.90++; "++" adds service charge and GST.
    price_min_cents: 3490,
    price_max_cents: 4790,
    hours_snippet: "Sat – Sun & PH 11:30am – 10:30pm",
    source_url: "https://www.seoulgarden.com.sg/menu",
    source: "Buffet Menu & Prices | Seoul Garden. Halal grill & hotpot buffet. WEEKEND BUFFET Sat – Sun & PH 11:30am – 10:30pm. Adult Regular 34.90++, Premium 39.90++, Supreme 47.90++.",
    why_it_fits: "A halal grill and hotpot buffet that seats big groups, for dinner after the activity.",
  },
  {
    title: "Chinese dinner at Asia Grand",
    activity_type: "dinner",
    venue_name: "Asia Grand",
    area: null,
    // The booking page lists no menu prices.
    price_min_cents: null,
    price_max_cents: null,
    hours_snippet: "Dinner, Mon to Sun: 6pm to 10pm (Last order 9.30pm)",
    source_url: "https://www.tablecheck.com/en/asia-grand/reserve/landing",
    source: "Asia Grand reservations. The menu prices are subject to 10% service charge and prevailing government taxes. For table bookings of 8 persons and above, a credit hold of $300 or equivalent is required.",
    why_it_fits: "A sit-down Chinese dinner if the group wants something more special.",
  },
];

/** Reactions on the shared card: member key, option index, up or down. */
export const REACTIONS: readonly [DemoMemberKey, number, "up" | "down"][] = [
  ["priya", 0, "up"],
  ["arun", 0, "up"],
  ["jiahui", 1, "up"],
  ["aisha", 2, "up"],
  ["weiming", 1, "up"],
  ["weiming", 3, "down"],
];

/**
 * The week of chat, oldest first: [days before now, SGT time, author, text].
 * Planning facts are mixed with ordinary noise, the way a real group talks.
 */
export const CHAT: readonly [number, string, DemoMemberKey, string][] = [
  [6, "20:14", "arun", "Guess who's back from Penang for good 🙌"],
  [6, "20:15", "jiahui", "ARUN!! finally"],
  [6, "20:17", "priya", "Welcome back! We need a proper meetup"],
  [6, "20:18", "aisha", "Yes pls, it's been like 4 months"],
  [6, "20:31", "weiming", "I'm in, exams end next week"],
  [5, "09:02", "priya", "Ok so when is everyone free? Thinking a Saturday"],
  [5, "09:40", "jiahui", "Not this Sat, I have my cousin's wedding"],
  [5, "10:05", "arun", "Next Saturday works for me"],
  [5, "12:30", "aisha", "Next Sat afternoon onwards is good"],
  [5, "13:11", "weiming", "Same, anytime after 2pm"],
  [5, "13:12", "priya", "Next Saturday it is then, from 2pm"],
  [4, "19:45", "jiahui", "Can we do karaoke at some point 🎤"],
  [4, "19:46", "arun", "Haven't climbed in ages, I miss bouldering"],
  [4, "19:50", "priya", "Why not both? Kallang Wave has climbing and KTV in the same mall"],
  [4, "19:52", "aisha", "As long as dinner is halal I'm good with anything"],
  [4, "19:53", "priya", "Noted, halal for food 👍"],
  [4, "20:10", "weiming", "Can lah. Somewhere near an MRT pls"],
  [3, "08:15", "arun", "Kallang is central-ish for everyone right? I'm coming from Joo Koon so anything is far 😅"],
  [3, "08:20", "jiahui", "Punggol to Kallang is ok for me"],
  [3, "11:03", "aisha", "Did anyone see the new bubble tea place at Bedok Mall"],
  [3, "11:05", "jiahui", "The one with the long queue? Not worth it"],
  [2, "21:30", "priya", "Budget wise, around $40 each for the whole thing ok?"],
  [2, "21:34", "arun", "Fine with me"],
  [2, "21:40", "jiahui", "Ok"],
  [2, "21:41", "aisha", "Ok can"],
  [2, "22:02", "weiming", "👍"],
  [1, "18:20", "arun", "Also I need to catch the train home, Joo Koon is far, so not too late pls"],
  [1, "18:22", "priya", "Let's aim to finish by 9pm then"],
  [1, "18:40", "jiahui", "So it's 5 of us right?"],
  [1, "18:41", "priya", "Yup 5. I'll ask W for some options"],
];

/** One group in the demo: who is in it, its chat, the votes, and which Saturday it plans. */
export type DemoGroup = {
  name: string;
  members: readonly DemoMemberKey[];
  /** Who asked W and shared the card. */
  owner: DemoMemberKey;
  description: string;
  activityHint: string;
  /** Weeks after the first demo Saturday. */
  weeksLater: number;
  chat: readonly [number, string, DemoMemberKey, string][];
  reactions: readonly [DemoMemberKey, number, "up" | "down"][];
  shareNote: string;
};

/**
 * Two groups, the same four venues. With Wei Ming in the group, naming the
 * best fit would hint at his budget, so the gate shows nothing. The climbing
 * crew has no limit that decides anything, so the same engine is free to name
 * Climb Central as the best fit. Judges see the gate both ways.
 */
export const GROUPS: readonly DemoGroup[] = [
  {
    name: GROUP_NAME,
    members: ["priya", "aisha", "weiming", "arun", "jiahui"],
    owner: "priya",
    description: "Welcome-back meetup for Arun: climbing or karaoke, then a halal dinner",
    activityHint: "climbing or karaoke",
    weeksLater: 0,
    chat: CHAT,
    reactions: REACTIONS,
    shareNote: "Here's what W found for Saturday, vote away!",
  },
  {
    name: "Kallang climbing crew",
    members: ["priya", "aisha", "arun", "jiahui"],
    owner: "priya",
    description: "Monthly climb at Kallang, then dinner",
    activityHint: "bouldering",
    weeksLater: 1,
    chat: [
      [4, "21:05", "jiahui", "Monthly climb is the Saturday after next right?"],
      [4, "21:07", "priya", "Yes! Same time, 2pm"],
      [4, "21:10", "arun", "I'm finally back so count me in 💪"],
      [3, "12:15", "aisha", "My forearms still hurt from last month 😂"],
      [3, "12:16", "jiahui", "That means it worked"],
      [2, "19:30", "arun", "Kallang Wave again? Or somewhere new"],
      [2, "19:33", "priya", "Let me ask W, it can check other places too"],
      [1, "20:00", "aisha", "Dinner after has to be halal pls"],
      [1, "20:02", "priya", "Always 👍"],
    ],
    // Aisha's down vote on the non-halal dinner matters: without it the gate's
    // answer here depends on how the database's random ids happen to sort.
    reactions: [
      ["jiahui", 0, "up"],
      ["arun", 0, "up"],
      ["aisha", 3, "down"],
    ],
    shareNote: "Options for our monthly climb",
  },
];

/** The Saturday at least four days ahead, as a Singapore date (YYYY-MM-DD). */
export function demoSaturday(now: Date, weeksLater = 0): string {
  const sgt = new Date(now.getTime() + 8 * 3600_000);
  const day = sgt.getUTCDay();
  let ahead = (6 - day + 7) % 7;
  if (ahead < 4) ahead += 7;
  const d = new Date(Date.UTC(sgt.getUTCFullYear(), sgt.getUTCMonth(), sgt.getUTCDate() + ahead + 7 * weeksLater));
  return d.toISOString().slice(0, 10);
}

/** Singapore wall-clock time on a Singapore date, as a UTC ISO string. */
export function sgtIso(date: string, hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, mo! - 1, d!, h! - 8, m!)).toISOString();
}

/** When a chat line was sent: `daysAgo` Singapore days before `now`, at the given Singapore time. */
export function chatTime(now: Date, daysAgo: number, hhmm: string): Date {
  const sgt = new Date(now.getTime() + 8 * 3600_000 - daysAgo * 86_400_000);
  const date = sgt.toISOString().slice(0, 10);
  const at = new Date(sgtIso(date, hhmm));
  // A line "today" that would land in the future is pulled back to just before now.
  return at.getTime() > now.getTime() ? new Date(now.getTime() - 60 * 60_000) : at;
}

import {
  SUGGESTION_MAX_REFINEMENTS, SUGGESTION_TEXT_MAX, SuggestionCardMetaSchema,
  type ChatMessage, type ChooseSuggestion, type StartSuggestionSet, type Suggestion, type SuggestionCardMeta,
  type SuggestionReaction, type SuggestionSet,
} from "@wibez/core";
import { sgTime } from "./format";
import { activityLabel } from "./plan-activities";
import { windowEnd } from "./plan-calendar";
import {
  BUDGET_MESSAGE, MAX_HEADCOUNT, MIN_HEADCOUNT, budgetCents, moneyShort, validateStep,
  type ComposerIssue, type ComposerState,
} from "./plan-composer";

/**
 * Pure logic behind "ask W for options": what each state of a set looks like,
 * who may do what, how the review screen polls, how reactions update, and how
 * the composer becomes the request body. No network, no React.
 *
 * Truth rules (docs/PLAN-SUGGESTIONS.md): nothing is shown that the API did not
 * send. A price, an hours quote, a venue and a source are rendered exactly as
 * given; a missing one is said to be missing, never filled in. The copy never
 * claims a place is free, held or arranged: the server cannot know, so neither
 * can the screen. `plan-suggestions.test.ts` scans every string below.
 */

/* ── Copy ─────────────────────────────────────────────────────────────────── */

export const SUGGESTION_COPY = {
  directions: "Directions",
  // Who made it
  byW: "Suggested by W, the AI assistant",
  byWShort: "Suggested by W",

  // Composer entry
  entryButton: "Get options from W",
  entryTitle: "Get options from W",
  entryLine: "W searches the web for places in Singapore and shows what each source says.",
  descriptionLabel: "What are you after? (optional)",
  descriptionPlaceholder: "Something chill near Tampines, ok with outdoors",
  descriptionA11y: "What you are after, optional, up to 300 characters",
  disclosure:
    "Sent to W's search and AI providers: your description, the budget, the dates you picked, how many of you, "
    + "the activity, and that it is in Singapore. Chat messages and private limits are not sent.",
  budgetLine: "Budget cap, set above.",
  budgetLabel: "Most you would pay each",
  getOptions: "Get options",
  starting: "Starting…",
  closeEntry: "Not now",

  // Review screen
  reviewTitle: "Options from W",
  onlyYou: "Only you can see these until you share them.",
  sharedNote: "Shared with the group. Anything you refine here updates the card in the chat.",
  chosenNote: "The group's plan was made from one of these options.",
  generatingTitle: "Searching and checking sources…",
  generatingBody: "W is looking for places in Singapore and checking each one against its source.",
  generatingRefineTitle: "Refining the options…",
  generatingRefineBody: "The earlier options stay here until the new ones are ready.",
  stopWaiting: "Stop waiting",
  stopWaitingNote: "Leaving does not cancel the search. Return from the same plan to check it again.",
  failedTitle: "W could not find options",
  failedFallback: "Something went wrong while searching. Nothing was saved.",
  backToPlanning: "Back to planning",
  backToChat: "Back to chat",
  stalledTitle: "This is taking longer than expected",
  stalledBody: "W has not finished. You can check again, or go back.",
  checkAgain: "Check again",
  loadError: "Could not load these options.",
  retry: "Try again",
  noOptionsLeft: "You have removed every option. Refine to ask W again.",
  overYourBudget: "Over your budget",
  overBudget: "Over budget",
  priceNotFound: "Price not found",
  availabilityNotChecked: "Availability not checked. Confirm with the venue.",
  hoursListedLabel: "Hours listed on the source",
  whyLabel: "Why it fits",
  remove: "Remove",
  removeTitle: "Remove this option?",
  removeBody: "It will not be shared with the group. This cannot be undone.",
  removeFailed: "Could not remove that option.",
  refineLabel: "Refine",
  refinePlaceholder: "Cheaper, and indoors",
  refineA11y: "How to change these options, up to 300 characters",
  refineButton: "Refine options",
  refining: "Starting…",
  refineRunning: "W is still working on the last request.",
  refineChosen: "A plan was already made from these options.",
  refineUsedUp: "You have used all your refinements.",
  refineEmpty: "Write what to change first.",
  refineNotice: "A refinement uses one of your refinements and replaces these options.",
  lastErrorPrefix: "The last refinement did not work.",
  share: "Share with the group",
  sharing: "Sharing…",
  shareFailed: "Could not share these options.",
  shareBlockedFailed: "These options cannot be shared until a refinement works.",
  shareBlockedRunning: "Wait for W to finish.",
  shareBlockedEmpty: "Keep at least one option to share.",

  // Chat card
  cardLoading: "Loading options…",
  cardError: "Could not load these options.",
  cardGone: "You can no longer see these options.",
  goodIdea: "Good idea",
  notForMe: "Not for me",
  reactFailed: "Could not save your reaction. Try again.",
  reactOutdated: "W just updated these options. Take another look.",
  reactionsClosed: "Reactions are closed.",
  refineCard: "Refine",
  turnIntoPlan: "Turn into a plan",
  becamePlan: "Became the plan",
  openPlan: "Open the plan",
  chosenBanner: "One option became the plan.",
  refiningCard: "W is refining these options.",

  // Turn into a plan
  chooseTitle: "Turn into a plan",
  chooseBody: "Pick the times and headcount. The group then votes on the plan. Creating it does not arrange anything with the venue.",
  chooseWhen: "When could the group go?",
  chooseHeadcount: "How many of you",
  chooseAsked: "You asked W about:",
  chooseBookingLabel: "Do you need help with booking?",
  chooseBookingYes: "We need help with booking",
  chooseBookingYesLine: "Confirm the details, request a cloud AI draft, then an admin checks the quote.",
  chooseBookingNo: "We will sort it ourselves",
  chooseBookingNoLine: "A free plan. We stay out of the way.",
  chooseCreate: "Create plan",
  choosing: "Creating…",
  chooseCancel: "Cancel",
  chooseFailed: "The plan was not created.",
  sourceFallback: "Source",
  sourceNoLink: "No link for this source",
} as const;

/** Spoken or shown text built from numbers. Kept beside the constants so the copy scan sees it. */
export const copyFor = {
  version: (n: number) => `Version ${n}`,
  optionCount: (n: number) => `${n} ${n === 1 ? "option" : "options"}`,
  counter: (used: number, max: number = SUGGESTION_TEXT_MAX) => `${used}/${max}`,
  refinementsLeft: (left: number) => `${left} of ${SUGGESTION_MAX_REFINEMENTS} refinements left`,
  announceReady: (n: number) => `W found ${n} ${n === 1 ? "option" : "options"}.`,
  announceFailed: "W could not find options.",
  announceGenerating: "Searching and checking sources.",
  announceShared: "Shared with the group.",
  announceRemoved: (title: string) => `Removed ${title}.`,
  goodIdeaLabel: (title: string) => `Good idea: ${title}`,
  notForMeLabel: (title: string) => `Not for me: ${title}`,
  reactionCount: (n: number) => `${n} ${n === 1 ? "person" : "people"}`,
  reactionsFor: (title: string) => `Reactions to ${title}`,
  sourceLink: (domain: string) => `Open source: ${domain}`,
  sourceLine: (domain: string, checked: string) => `${domain} · ${checked}`,
  turnIntoPlanLabel: (title: string) => `Turn into a plan: ${title}`,
  removeLabel: (title: string) => `Remove ${title}`,
  chooseFor: (title: string) => `For: ${title}`,
  headcountText: (n: number) => `${n} ${n === 1 ? "person" : "people"}`,
} as const;

/** Words this feature must never print: the server cannot know a slot is free, held or arranged. */
export const FORBIDDEN_COPY = /available|booked|reserved|confirmed/i;

/** Every string the feature owns, with the builders called on sample input. Used by the copy scan. */
export function allCopyStrings(): string[] {
  const fixed = Object.values(SUGGESTION_COPY) as string[];
  const built = [
    copyFor.version(2), copyFor.optionCount(1), copyFor.optionCount(3), copyFor.counter(12), copyFor.refinementsLeft(3),
    copyFor.announceReady(1), copyFor.announceReady(4), copyFor.announceFailed, copyFor.announceGenerating,
    copyFor.announceShared, copyFor.announceRemoved("Pickleball at Kallang"), copyFor.goodIdeaLabel("Pickleball at Kallang"),
    copyFor.notForMeLabel("Pickleball at Kallang"), copyFor.reactionCount(1), copyFor.reactionCount(2),
    copyFor.reactionsFor("Pickleball at Kallang"), copyFor.sourceLink("example.com"), copyFor.sourceLine("example.com", "checked 2h ago"),
    copyFor.turnIntoPlanLabel("Pickleball at Kallang"), copyFor.removeLabel("Pickleball at Kallang"),
    copyFor.chooseFor("Pickleball at Kallang"), copyFor.headcountText(1), copyFor.headcountText(4),
    ...Object.values(START_ERROR_COPY), ...Object.values(ERROR_FALLBACKS),
  ];
  return [...fixed, ...built];
}

/* ── Errors, in plain words ───────────────────────────────────────────────── */

/** The codes after which the feature cannot run here at all: the entry hides rather than staying a dead button. */
export const FEATURE_UNAVAILABLE_CODES = [
  "plan_suggestions_disabled", "assistant_disabled", "assistant_not_configured", "search_not_configured", "group_ai_disabled",
] as const;

const START_ERROR_COPY: Record<string, string> = {
  plan_suggestions_disabled: "Option search is switched off for this service. The service owner needs to enable plan suggestions.",
  assistant_disabled: "W is switched off for this service.",
  assistant_not_configured: "The AI provider is not connected for option search. Contact the service owner.",
  search_not_configured: "Web search is not connected. The service owner needs to configure Tavily.",
  group_ai_disabled: "W is turned off for this group in its settings.",
  suggestion_daily_cap: "This group has used today's option searches. Try again tomorrow.",
  assistant_rate_limit: "W is busy. Wait a minute and try again.",
  group_archived: "This group is archived, so nothing new can be started.",
  not_a_member: "You are not in this group any more.",
  group_not_found: "This group could not be found.",
  invalid_body: "Check your description and budget, then try again.",
  suggestion_run_in_flight: "W is still working on the last request.",
  refine_limit_reached: "You have used all your refinements.",
  suggestion_already_chosen: "A plan was already made from these options.",
  suggestion_creator_only: "Only the person who asked W can do that.",
  suggestions_already_shared: "These options are already shared, so they cannot be removed.",
  suggestions_not_ready: "These options are not ready yet.",
  no_options_left: "Keep at least one option to share.",
  suggestion_set_not_found: "These options could not be found.",
  suggestion_not_found: "That option could not be found.",
  suggestion_outdated: "W just updated these options. Take another look.",
  suggestions_not_shared: "These options have not been shared yet.",
};
const ERROR_FALLBACKS = { generic: "Something went wrong. Try again." } as const;

export type CodedError = { code?: unknown; message?: unknown };

/** The sentence to show for a failed call: ours for a known code, the server's own otherwise. */
export function suggestionErrorText(error: unknown): string {
  const e = (error ?? {}) as CodedError;
  const code = typeof e.code === "string" ? e.code : "";
  if (START_ERROR_COPY[code]) return START_ERROR_COPY[code]!;
  if (error instanceof Error && error.message.trim()) return error.message;
  return ERROR_FALLBACKS.generic;
}

export const errorCode = (error: unknown): string | null => {
  const code = (error as CodedError | null)?.code;
  return typeof code === "string" ? code : null;
};

export const isFeatureUnavailable = (error: unknown): boolean =>
  (FEATURE_UNAVAILABLE_CODES as readonly string[]).includes(errorCode(error) ?? "");

/* ── Does the composer offer it? ──────────────────────────────────────────── */

/** What the cheap probe (the group's shared-options list) found. */
export type Probe = "checking" | "ok" | "unavailable";

/**
 * The probe is `GET /groups/:id/suggestion-sets`: it answers 503
 * `plan_suggestions_disabled` while the feature flag is off, and only needs
 * membership otherwise. Any failure reads as "unavailable", because a button
 * that may not work is worse than none.
 */
export const probeOutcome = (error: unknown | null): Probe => (error === null ? "ok" : "unavailable");

/** The entry shows only when the group has W on (`host_enabled`) and the probe passed. */
export const showEntry = (hostEnabled: boolean | undefined, probe: Probe): boolean => hostEnabled === true && probe === "ok";

/* ── Money, time and sources ──────────────────────────────────────────────── */

/**
 * "S$15–S$25 each", "S$15 each", "From S$15 each", "Up to S$25 each", or
 * "Price not found" when the source gave none. Integer cents in, text out.
 */
export function priceText(min: number | null, max: number | null): string {
  if (min === null && max === null) return SUGGESTION_COPY.priceNotFound;
  if (min !== null && max !== null) return min === max ? `${moneyShort(min)} each` : `${moneyShort(min)}–${moneyShort(max)} each`;
  if (min !== null) return `From ${moneyShort(min)} each`;
  return `Up to ${moneyShort(max!)} each`;
}

/** The host of an http(s) link, lower-cased and without "www.", or null for anything else. */
export function sourceDomain(url: string): string | null {
  const m = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url.trim());
  if (!m) return null;
  const host = m[1]!.toLowerCase().replace(/^www\./, "");
  return host.includes(".") ? host : null;
}

/** The link to open: only plain http(s) with a host, never another scheme. */
export const safeSourceUrl = (url: string): string | null => (sourceDomain(url) ? url.trim() : null);

/** Only explicit demo markers and reserved example domains identify synthetic data. */
export function isDemoContent(title: string, urls: readonly string[] = []): boolean {
  return /\(demo\)/i.test(title) || urls.some(url => {
    const domain = sourceDomain(url);
    return domain === "example.com" || !!domain?.endsWith(".example.com");
  });
}

/** "checked just now", "checked 12m ago", "checked 3h ago", "checked 2d ago", then "checked 4 Nov". */
export function checkedAgo(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "checked earlier";
  const mins = Math.max(0, Math.floor((now - at) / 60_000));
  if (mins < 1) return "checked just now";
  if (mins < 60) return `checked ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `checked ${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `checked ${days}d ago`;
  return `checked ${sgTime(iso, { hour: undefined, minute: undefined })}`;
}

/* ── One option ───────────────────────────────────────────────────────────── */

export type AvailabilityView =
  | { kind: "not_checked"; text: string }
  | { kind: "hours_listed"; label: string; quote: string };

export type OptionView = {
  id: string;
  title: string;
  /** Venue and area exactly as sent; null only when the venue name is blank. */
  venueLine: string | null;
  price: { text: string; found: boolean };
  overBudget: boolean;
  availability: AvailabilityView;
  why: string;
  source: { domain: string | null; url: string | null; title: string | null; checked: string };
  /** Google Maps transit directions to the venue, from wherever the viewer is. null when there is no venue name. */
  directionsUrl: string | null;
};

/**
 * Availability is shown as the server gives it. `hours_listed` needs the quoted
 * snippet: without one there is nothing to show, so it reads as not checked.
 */
export function availabilityView(s: Pick<Suggestion, "availability" | "hours_snippet">): AvailabilityView {
  const quote = s.hours_snippet?.trim();
  if (s.availability === "hours_listed" && quote) {
    return { kind: "hours_listed", label: SUGGESTION_COPY.hoursListedLabel, quote };
  }
  return { kind: "not_checked", text: SUGGESTION_COPY.availabilityNotChecked };
}

export function optionView(s: Suggestion, now: number): OptionView {
  const venue = s.venue_name.trim();
  const area = s.area?.trim();
  const found = s.price_min_cents !== null || s.price_max_cents !== null;
  return {
    id: s.id,
    title: s.title,
    venueLine: venue ? (area ? `${venue} · ${area}` : venue) : null,
    directionsUrl: venue ? directionsUrl(venue, area ?? null) : null,
    price: { text: priceText(s.price_min_cents, s.price_max_cents), found },
    // The tag needs a price: the server never flags one without it, and neither do we.
    overBudget: s.over_budget && found,
    availability: availabilityView(s),
    why: s.why_it_fits,
    source: {
      domain: sourceDomain(s.source_url),
      url: safeSourceUrl(s.source_url),
      title: s.source_title?.trim() || null,
      checked: checkedAgo(s.checked_at, now),
    },
  };
}

/* ── One set ──────────────────────────────────────────────────────────────── */

export const isRunning = (set: SuggestionSet) => set.generating_version !== null || set.status === "generating";
export const isShared = (set: SuggestionSet) => set.shared_at !== null || set.status === "shared" || set.status === "chosen";
export const isChosen = (set: SuggestionSet) => set.chosen_suggestion_id !== null || set.status === "chosen";

/** The options to show: this version's, not removed, in the server's order. */
export function visibleOptions(set: SuggestionSet): Suggestion[] {
  if (set.current_version === 0) return [];
  return set.suggestions
    .filter((s) => !s.removed && s.version === set.current_version)
    .sort((a, b) => a.position - b.position);
}

export type Phase = "generating" | "failed" | "ready" | "shared" | "chosen";

export function phaseOf(set: SuggestionSet): Phase {
  const options = visibleOptions(set);
  if (isRunning(set) && options.length === 0) return "generating";
  if (isChosen(set)) return "chosen";
  if (set.status === "failed" && options.length === 0) return "failed";
  if (isShared(set)) return "shared";
  return "ready";
}

/** The sentence under a failed or half-failed set: the server's reason, or a plain fallback. */
export const failureText = (set: SuggestionSet): string =>
  set.failure_reason?.trim() || set.last_error?.trim() || SUGGESTION_COPY.failedFallback;

/** A refinement that failed while the earlier options are still shown. */
export const lastRefineError = (set: SuggestionSet): string | null => {
  const reason = set.last_error?.trim();
  return reason && visibleOptions(set).length > 0 ? `${SUGGESTION_COPY.lastErrorPrefix} ${reason}` : null;
};

export type Permissions = {
  canReact: boolean;
  canRemove: boolean;
  canRefine: boolean;
  /** Why refining is off, to show beside the disabled control; null when it is on or not the creator's to see. */
  refineBlocked: string | null;
  canShare: boolean;
  shareBlocked: string | null;
  canChoose: boolean;
  /** Reactions show but cannot change. */
  readOnly: boolean;
};

/**
 * Who may do what, mirroring the server so a button is never offered that the
 * API will refuse: the creator removes before sharing, refines until the limit
 * (not while a run is in flight, not once chosen), shares a `ready` set that
 * still has an option, and chooses from a shared one. Any member reacts to a
 * shared set until an option is chosen.
 */
export function permissionsFor(set: SuggestionSet): Permissions {
  const creator = set.is_creator;
  const running = isRunning(set);
  const shared = isShared(set);
  const chosen = isChosen(set);
  const options = visibleOptions(set).length;

  let refineBlocked: string | null = null;
  if (creator) {
    if (chosen) refineBlocked = SUGGESTION_COPY.refineChosen;
    else if (running) refineBlocked = SUGGESTION_COPY.refineRunning;
    else if (set.refinements_left <= 0) refineBlocked = SUGGESTION_COPY.refineUsedUp;
  }
  const refineStatusOk = set.status === "ready" || set.status === "failed" || set.status === "shared";

  let shareBlocked: string | null = null;
  if (creator && !shared) {
    if (running) shareBlocked = SUGGESTION_COPY.shareBlockedRunning;
    else if (options === 0) shareBlocked = SUGGESTION_COPY.shareBlockedEmpty;
    else if (set.status !== "ready") shareBlocked = SUGGESTION_COPY.shareBlockedFailed;
  }

  return {
    canReact: shared && !chosen,
    canRemove: creator && !shared && !chosen && !running && options > 0,
    canRefine: creator && !chosen && !running && set.refinements_left > 0 && refineStatusOk,
    refineBlocked,
    canShare: creator && !shared && !chosen && !running && options > 0 && set.status === "ready",
    shareBlocked,
    canChoose: creator && shared && !chosen && !running && options > 0,
    readOnly: chosen,
  };
}

/** The option that became the plan, if the set is chosen. */
export const chosenOption = (set: SuggestionSet): Suggestion | null =>
  set.chosen_suggestion_id ? set.suggestions.find((s) => s.id === set.chosen_suggestion_id) ?? null : null;

/* ── Screen-reader announcements ──────────────────────────────────────────── */

/** What to say politely when a set moves between phases. Null when nothing changed worth saying. */
export function phaseAnnouncement(before: SuggestionSet | null, after: SuggestionSet): string | null {
  const was = before ? phaseOf(before) : null;
  const now = phaseOf(after);
  const runningBefore = before ? isRunning(before) : false;
  const runningNow = isRunning(after);
  if (!before) return now === "generating" ? copyFor.announceGenerating : null;
  if (!runningBefore && runningNow) return copyFor.announceGenerating;
  if (runningBefore && !runningNow) {
    if (now === "failed") return copyFor.announceFailed;
    return copyFor.announceReady(visibleOptions(after).length);
  }
  if (was !== "shared" && was !== "chosen" && now === "shared") return copyFor.announceShared;
  return null;
}

/* ── Polling the review screen ────────────────────────────────────────────── */

export const POLL_FAST_MS = 3_000;
export const POLL_SLOW_MS = 6_000;
/** After this many polls the interval relaxes. */
export const POLL_FAST_COUNT = 10;
/** The server fails a run after 15 minutes; one more minute is allowed for that to show. */
export const POLL_GIVE_UP_MS = 16 * 60_000;
export const POLL_MAX_ERRORS = 3;

export type PollStop = "inactive" | "settled" | "timeout" | "errors";

/**
 * Whether to poll again, and after how long. Polling runs only while the set
 * has a run in flight AND the screen is focused and the app or tab is visible.
 * It stops (and says why) when the run has settled, after 16 minutes, or after
 * three failed requests in a row. "inactive" is a pause: it resumes by itself.
 */
export function pollDecision(input: {
  set: SuggestionSet | null; active: boolean; startedAt: number; now: number; polls: number; consecutiveErrors: number;
}): { poll: boolean; delayMs: number; stop: PollStop | null } {
  const { set, active, startedAt, now, polls, consecutiveErrors } = input;
  const delayMs = polls < POLL_FAST_COUNT ? POLL_FAST_MS : POLL_SLOW_MS;
  if (!active) return { poll: false, delayMs, stop: "inactive" };
  if (consecutiveErrors >= POLL_MAX_ERRORS) return { poll: false, delayMs, stop: "errors" };
  if (set && !isRunning(set)) return { poll: false, delayMs, stop: "settled" };
  if (now - startedAt >= POLL_GIVE_UP_MS) return { poll: false, delayMs, stop: "timeout" };
  return { poll: true, delayMs, stop: null };
}

/** How often a chat card quietly refreshes for other members' reactions, while the chat is in view. */
export const CARD_REFRESH_MS = 20_000;

/* ── Refine ───────────────────────────────────────────────────────────────── */

export type RefineCheck = { ok: true; prompt: string } | { ok: false; message: string };

export function checkRefine(text: string): RefineCheck {
  const prompt = text.trim();
  if (prompt === "") return { ok: false, message: SUGGESTION_COPY.refineEmpty };
  if (prompt.length > SUGGESTION_TEXT_MAX) return { ok: false, message: `Keep it under ${SUGGESTION_TEXT_MAX} characters.` };
  return { ok: true, prompt };
}

/* ── Reactions ────────────────────────────────────────────────────────────── */

export type ReactionEntry = { up: number; down: number; mine: SuggestionReaction | null };
export type ReactionState = {
  entries: Record<string, ReactionEntry>;
  /** The entry as it was before an optimistic change, for rollback. At most one per option. */
  pending: Record<string, ReactionEntry>;
};

export const initialReactions = (): ReactionState => ({ entries: {}, pending: {} });

/** Tapping the reaction you already have clears it; tapping the other one switches. */
export const nextReaction = (current: SuggestionReaction | null, tapped: SuggestionReaction): SuggestionReaction | null =>
  current === tapped ? null : tapped;

/** The counts after `mine` changes to `next`: the old reaction leaves, the new one joins. */
export function withReaction(entry: ReactionEntry, next: SuggestionReaction | null): ReactionEntry {
  const out = { ...entry, mine: next };
  if (entry.mine) out[entry.mine] = Math.max(0, out[entry.mine] - 1);
  if (next) out[next] += 1;
  return out;
}

export type ReactionAction =
  | { type: "load"; suggestions: readonly Pick<Suggestion, "id" | "reactions" | "my_reaction">[] }
  | { type: "tap"; id: string; tapped: SuggestionReaction }
  | { type: "saved"; id: string; reaction: SuggestionReaction | null; reactions: { up: number; down: number } }
  | { type: "failed"; id: string };

/**
 * Optimistic reactions with rollback. A load from the server replaces every
 * option except one with a change still on its way, so a refresh never undoes
 * a tap. A second tap on an option waits for the first to settle.
 */
export function reactionsReducer(state: ReactionState, action: ReactionAction): ReactionState {
  switch (action.type) {
    case "load": {
      const entries: Record<string, ReactionEntry> = {};
      const pending: Record<string, ReactionEntry> = {};
      for (const s of action.suggestions) {
        const fresh: ReactionEntry = { up: s.reactions.up, down: s.reactions.down, mine: s.my_reaction };
        if (state.pending[s.id] && state.entries[s.id]) {
          entries[s.id] = state.entries[s.id]!;
          pending[s.id] = state.pending[s.id]!;
        } else entries[s.id] = fresh;
      }
      return { entries, pending };
    }
    case "tap": {
      const entry = state.entries[action.id];
      if (!entry || state.pending[action.id]) return state;
      return {
        entries: { ...state.entries, [action.id]: withReaction(entry, nextReaction(entry.mine, action.tapped)) },
        pending: { ...state.pending, [action.id]: entry },
      };
    }
    case "saved": {
      if (!state.entries[action.id]) return state;
      const { [action.id]: _done, ...pending } = state.pending;
      return {
        entries: { ...state.entries, [action.id]: { up: action.reactions.up, down: action.reactions.down, mine: action.reaction } },
        pending,
      };
    }
    case "failed": {
      const before = state.pending[action.id];
      if (!before) return state;
      const { [action.id]: _done, ...pending } = state.pending;
      return { entries: { ...state.entries, [action.id]: before }, pending };
    }
  }
}

/* ── The chat card's message ──────────────────────────────────────────────── */

/**
 * The card meta of a chat message, or null. Only a host message with the
 * `plan_suggestions` card and a valid body renders as a card; anything else
 * (deleted, wrong kind, malformed meta) stays an ordinary message.
 */
export function suggestionCardMeta(message: Pick<ChatMessage, "kind" | "meta" | "deleted">): SuggestionCardMeta | null {
  if (message.deleted || message.kind !== "host") return null;
  const parsed = SuggestionCardMetaSchema.safeParse(message.meta);
  return parsed.success ? parsed.data : null;
}

/* ── Composer → request ───────────────────────────────────────────────────── */

export const DESCRIPTION_MAX = SUGGESTION_TEXT_MAX;
export const ACTIVITY_HINT_MAX = 50;

/**
 * Problems that stop "Get options": the first three steps' own checks, then
 * the budget (always needed here: the cap is what W filters on).
 */
export function validateStart(state: ComposerState, now: number = Date.now()): ComposerIssue | null {
  const first = validateStep(1, state, now) ?? validateStep(2, state, now);
  if (first) return first;
  if (!Number.isInteger(state.headcount) || state.headcount < MIN_HEADCOUNT || state.headcount > MAX_HEADCOUNT) {
    return { step: 3, field: "headcount", message: `Choose between ${MIN_HEADCOUNT} and ${MAX_HEADCOUNT} people.` };
  }
  if (budgetCents(state.budget) === null) return { step: 3, field: "budget", message: BUDGET_MESSAGE };
  return null;
}

/**
 * The start-set body from the composer: its activity, picked times (best first,
 * as the plan would carry them), headcount and budget cap in integer cents.
 * Only these and the description go out; the server sends on their dates, not
 * who picked them. Throws if something is missing; validate first.
 */
export function startFields(state: ComposerState, description: string, now: number = Date.now()): Omit<StartSuggestionSet, "client_nonce"> {
  const issue = validateStart(state, now);
  const cap = budgetCents(state.budget);
  if (issue || !state.activity || cap === null) throw new Error(issue?.message ?? "The request is incomplete.");
  const text = description.trim().slice(0, DESCRIPTION_MAX);
  return {
    ...(text ? { description: text } : {}),
    budget_cap_cents: cap,
    headcount: state.headcount,
    windows: state.selected.map((id, preference) => ({ start: id, end: windowEnd(id), preference })),
    activity_hint: activityLabel(state.activity).slice(0, ACTIVITY_HINT_MAX),
  };
}

export const startBody = (state: ComposerState, input: { description: string; nonce: string }, now: number = Date.now()): StartSuggestionSet =>
  ({ ...startFields(state, input.description, now), client_nonce: input.nonce });

/**
 * One nonce per distinct request. Sending the same nonce returns the set the
 * first call made, which is right for a retry and wrong if anything changed, so
 * the nonce is kept only while the body (apart from the nonce) is identical.
 */
export function nonceFor(
  previous: { key: string; nonce: string } | null, body: Omit<StartSuggestionSet, "client_nonce">, makeNonce: () => string,
): { key: string; nonce: string } {
  const key = JSON.stringify(body);
  return previous && previous.key === key ? previous : { key, nonce: makeNonce() };
}

/* ── Turn an option into a plan ───────────────────────────────────────────── */

/**
 * The API returns the headcount and the Singapore dates asked about, but not
 * the times or the booking choice, so the sheet asks for those two and
 * prefills the headcount.
 */
export type ChooseDraft = { selected: string[]; headcount: number; needsBooking: boolean };

export const initialChooseDraft = (set: Pick<SuggestionSet, "headcount">): ChooseDraft => ({
  selected: [], headcount: Math.min(MAX_HEADCOUNT, Math.max(MIN_HEADCOUNT, set.headcount)), needsBooking: true,
});

export function validateChoose(draft: ChooseDraft, now: number = Date.now()): string | null {
  const when = validateStep(2, { activity: null, activityMode: "list", otherText: "", name: null, selected: draft.selected, headcount: draft.headcount, budget: { kind: "chip", cents: 0 }, needsBooking: draft.needsBooking }, now);
  if (when) return when.message;
  if (!Number.isInteger(draft.headcount) || draft.headcount < MIN_HEADCOUNT || draft.headcount > MAX_HEADCOUNT) {
    return `Choose between ${MIN_HEADCOUNT} and ${MAX_HEADCOUNT} people.`;
  }
  return null;
}

export function chooseBody(suggestionId: string, draft: ChooseDraft, now: number = Date.now()): ChooseSuggestion {
  const problem = validateChoose(draft, now);
  if (problem) throw new Error(problem);
  return {
    suggestion_id: suggestionId,
    windows: draft.selected.map((id, preference) => ({ start: id, end: windowEnd(id), preference })),
    headcount: draft.headcount,
    needs_booking: draft.needsBooking,
  };
}

/** The dates W was asked about, as the member reads them: "Sat 5 Dec, Sun 6 Dec". Empty when none were returned. */
export function askedDates(dates: readonly string[]): string {
  return dates
    .map((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) ? sgTime(`${d}T12:00:00+08:00`, { weekday: "short", hour: undefined, minute: undefined }) : "")
    .filter(Boolean).join(", ");
}

/**
 * A Google Maps directions link (the public URL scheme: no key, no cost). No
 * origin is sent, so Maps starts from the viewer's own location and WIBEZ never
 * learns or shares where anyone lives. Transit, because most of us take the MRT.
 */
export function directionsUrl(venueName: string, area: string | null): string {
  const destination = [venueName.trim(), area?.trim(), "Singapore"].filter(Boolean).join(", ");
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=transit`;
}

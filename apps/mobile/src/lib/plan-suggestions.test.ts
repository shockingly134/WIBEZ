import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChooseSuggestionSchema, StartSuggestionSetSchema, SuggestionSetSchema,
  type Suggestion, type SuggestionSet,
} from "@wibez/core";
import { chooseActivity, initialState, type ComposerState } from "./plan-composer";
import {
  CARD_REFRESH_MS, FORBIDDEN_COPY, POLL_FAST_COUNT, POLL_FAST_MS, POLL_GIVE_UP_MS, POLL_MAX_ERRORS, POLL_SLOW_MS,
  SUGGESTION_COPY, allCopyStrings, askedDates, availabilityView, checkRefine, checkedAgo, chooseBody, chosenOption, copyFor,
  errorCode, failureText, initialChooseDraft, initialReactions, isDemoContent, isFeatureUnavailable, lastRefineError, nextReaction, nonceFor,
  optionView, permissionsFor, phaseAnnouncement, phaseOf, pollDecision, priceText, probeOutcome,
  reactionsReducer, safeSourceUrl, showEntry, sourceDomain, startBody, suggestionCardMeta, suggestionErrorText,
  validateChoose, validateStart, visibleOptions, withReaction, type ReactionState,
} from "./plan-suggestions";

const NOW = Date.parse("2026-11-17T04:00:00.000Z");
const SET_ID = "00000000-0000-4000-8000-0000000000a1";
const GROUP = "00000000-0000-4000-8000-0000000000b1";
const ME = "00000000-0000-4000-8000-0000000000c1";
const FUTURE = "2026-12-05T02:00:00.000Z";

function option(n: number, o: Partial<Suggestion> = {}): Suggestion {
  return {
    id: `00000000-0000-4000-8000-00000000010${n}`, version: 1, position: n, title: `Option ${n}`, activity_type: "bowling",
    venue_name: `Venue ${n}`, area: "Tampines", price_min_cents: 1500, price_max_cents: 2500, over_budget: false,
    availability: "not_checked", hours_snippet: null, source_url: `https://www.example${n}.com/page?x=1`, source_title: `Source ${n}`,
    checked_at: new Date(NOW - 2 * 3_600_000).toISOString(), why_it_fits: "Close to where you live.", removed: false,
    reactions: { up: 0, down: 0 }, my_reaction: null, ...o,
  };
}

function set(o: Partial<SuggestionSet> = {}): SuggestionSet {
  return {
    id: SET_ID, group_id: GROUP, created_by: ME, status: "ready", current_version: 1, generating_version: null,
    refinements_used: 0, refinements_left: 5, description: "Something chill", budget_cap_cents: 3000, headcount: 4,
    candidate_dates: ["2026-12-05"], activity_hint: "bowling", failure_reason: null, last_error: null, shared_at: null,
    shared_message_id: null, request_id: null, chosen_suggestion_id: null, needs_model: false, is_creator: true, sent_to_providers: [],
    created_at: "2026-11-17T03:00:00.000Z", updated_at: "2026-11-17T03:00:00.000Z",
    suggestions: [option(1), option(2), option(3)], ...o,
  };
}

const shared = (o: Partial<SuggestionSet> = {}) => set({ status: "shared", shared_at: "2026-11-17T03:30:00.000Z", ...o });

describe("fixtures match the API contract", () => {
  it("parses as a SuggestionSet", () => {
    expect(SuggestionSetSchema.safeParse(set()).success).toBe(true);
  });
});

describe("copy scan", () => {
  it("never prints available, booked, reserved or confirmed", () => {
    const strings = allCopyStrings();
    expect(strings.length).toBeGreaterThan(80);
    for (const text of strings) expect(text, text).not.toMatch(FORBIDDEN_COPY);
  });
  it("catches the words, in any case, inside other words", () => {
    for (const bad of ["Available", "unavailable", "BOOKED", "reserved", "Confirmed", "rebooked"]) expect(bad).toMatch(FORBIDDEN_COPY);
    for (const good of ["Availability not checked. Confirm with the venue.", "booking", "Confirm"]) expect(good).not.toMatch(FORBIDDEN_COPY);
  });
  it("uses the exact availability sentence the brief names", () => {
    expect(SUGGESTION_COPY.availabilityNotChecked).toBe("Availability not checked. Confirm with the venue.");
    expect(SUGGESTION_COPY.hoursListedLabel).toBe("Hours listed on the source");
    expect(SUGGESTION_COPY.byW).toBe("Suggested by W, the AI assistant");
  });
  it("the screens and components hold no such wording either", () => {
    const files = [
      "app/suggestions/[id].tsx", "src/components/suggestion-card.tsx", "src/components/suggestion-parts.tsx",
      "src/components/suggestion-choose-sheet.tsx", "src/components/plan-suggestions-entry.tsx", "src/lib/use-suggestion-set.ts",
      "src/components/booking-review-view.tsx", "src/lib/booking-review.ts",
    ];
    for (const file of files) expect(readFileSync(resolve(process.cwd(), file), "utf8"), file).not.toMatch(FORBIDDEN_COPY);
  });
  it("copy for the surfaces the feature owns says it is W, an AI", () => {
    expect(SUGGESTION_COPY.byW).toMatch(/AI assistant/);
  });
});

describe("price text from integer cents", () => {
  it("formats a range, a single price, one-sided prices and no price", () => {
    expect(priceText(1500, 2500)).toBe("S$15–S$25 each");
    expect(priceText(1500, 1500)).toBe("S$15 each");
    expect(priceText(550, 800)).toBe("S$5.50–S$8 each");
    expect(priceText(1500, null)).toBe("From S$15 each");
    expect(priceText(null, 2500)).toBe("Up to S$25 each");
    expect(priceText(null, null)).toBe("Price not found");
    expect(priceText(0, 0)).toBe("S$0 each");
  });
});

describe("source domain, link and age", () => {
  it("marks explicit synthetic data without relabeling real or lookalike domains", () => {
    expect(isDemoContent("Dinner (demo)")).toBe(true);
    expect(isDemoContent("Dinner", ["https://www.example.com/menu"])).toBe(true);
    expect(isDemoContent("Dinner", ["https://menu.example.com/"])).toBe(true);
    expect(isDemoContent("Dinner", ["https://example.com.sg/menu"])).toBe(false);
    expect(isDemoContent("Dinner", ["https://example.com.evil.test/menu"])).toBe(false);
    expect(isDemoContent("Demonstration kitchen", ["https://venue.sg/menu"])).toBe(false);
  });
  it("reads the host of an http(s) link", () => {
    expect(sourceDomain("https://www.Strikelane.com.sg/bowling?x=1#top")).toBe("strikelane.com.sg");
    expect(sourceDomain("http://example.com")).toBe("example.com");
    expect(sourceDomain("https://user:pw@example.com/x")).toBe("example.com");
    expect(sourceDomain("https://example.com:8443/x")).toBe("example.com");
  });
  it("refuses anything else", () => {
    for (const bad of ["javascript:alert(1)", "ftp://example.com", "example.com", "https://localhost", "", "data:text/html,x", "//example.com"]) {
      expect(sourceDomain(bad), bad).toBeNull();
      expect(safeSourceUrl(bad), bad).toBeNull();
    }
  });
  it("returns the trimmed link when it is safe", () => {
    expect(safeSourceUrl(" https://example.com/a ")).toBe("https://example.com/a");
  });
  it("says how long ago it was checked", () => {
    const ago = (ms: number) => checkedAgo(new Date(NOW - ms).toISOString(), NOW);
    expect(ago(10_000)).toBe("checked just now");
    expect(ago(12 * 60_000)).toBe("checked 12m ago");
    expect(ago(3 * 3_600_000)).toBe("checked 3h ago");
    expect(ago(2 * 86_400_000)).toBe("checked 2d ago");
    expect(ago(-5_000)).toBe("checked just now");
    expect(ago(30 * 86_400_000)).toMatch(/^checked .*Oct/);
    expect(checkedAgo("garbage", NOW)).toBe("checked earlier");
  });
});

describe("availability", () => {
  it("not_checked is exactly the server's position", () => {
    expect(availabilityView({ availability: "not_checked", hours_snippet: null })).toEqual({
      kind: "not_checked", text: "Availability not checked. Confirm with the venue.",
    });
  });
  it("hours_listed shows the quoted snippet under its label", () => {
    expect(availabilityView({ availability: "hours_listed", hours_snippet: "Open daily 10am to 1am" })).toEqual({
      kind: "hours_listed", label: "Hours listed on the source", quote: "Open daily 10am to 1am",
    });
  });
  it("hours_listed without a snippet shows nothing it was not sent", () => {
    for (const hours_snippet of [null, "", "   "]) {
      expect(availabilityView({ availability: "hours_listed", hours_snippet }).kind).toBe("not_checked");
    }
  });
  it("a snippet on a not_checked option is not shown", () => {
    expect(availabilityView({ availability: "not_checked", hours_snippet: "Open daily" }).kind).toBe("not_checked");
  });
});

describe("option view, every price and budget combination", () => {
  it.each([
    ["range", 1500, 2500, false, "S$15–S$25 each", true, false],
    ["range over budget", 4000, 6000, true, "S$40–S$60 each", true, true],
    ["no price", null, null, false, "Price not found", false, false],
    ["flag without a price is ignored", null, null, true, "Price not found", false, false],
    ["minimum only, over budget", 4000, null, true, "From S$40 each", true, true],
  ])("%s", (_name, min, max, over, text, found, tag) => {
    const v = optionView(option(1, { price_min_cents: min, price_max_cents: max, over_budget: over }), NOW);
    expect(v.price).toEqual({ text, found });
    expect(v.overBudget).toBe(tag);
  });
  it("shows venue and area, the source domain and its age", () => {
    const v = optionView(option(1), NOW);
    expect(v.venueLine).toBe("Venue 1 · Tampines");
    expect(v.source).toEqual({ domain: "example1.com", url: "https://www.example1.com/page?x=1", title: "Source 1", checked: "checked 2h ago" });
    expect(v.title).toBe("Option 1");
    expect(v.why).toBe("Close to where you live.");
  });
  it("leaves out an area it was not given", () => {
    expect(optionView(option(1, { area: null }), NOW).venueLine).toBe("Venue 1");
    expect(optionView(option(1, { area: "  " }), NOW).venueLine).toBe("Venue 1");
    expect(optionView(option(1, { venue_name: " ", area: null }), NOW).venueLine).toBeNull();
  });
  it("keeps the source visible when its link cannot be opened", () => {
    const v = optionView(option(1, { source_url: "javascript:void(0)", source_title: "A page" }), NOW);
    expect(v.source.url).toBeNull();
    expect(v.source.domain).toBeNull();
    expect(v.source.title).toBe("A page");
  });
});

describe("what each set status looks like", () => {
  it("generating: first run in flight, nothing to show", () => {
    expect(phaseOf(set({ status: "generating", current_version: 0, generating_version: 1, suggestions: [] }))).toBe("generating");
  });
  it("a refine in flight keeps the earlier options, so it is not the generating screen", () => {
    expect(phaseOf(set({ generating_version: 2 }))).toBe("ready");
    expect(phaseOf(shared({ generating_version: 2 }))).toBe("shared");
  });
  it("failed with nothing to show", () => {
    expect(phaseOf(set({ status: "failed", current_version: 0, suggestions: [], failure_reason: "We couldn't find options." }))).toBe("failed");
  });
  it("a failed refine still shows the earlier version, with the reason as a notice", () => {
    const s = set({ status: "failed", last_error: "Search timed out." });
    expect(phaseOf(s)).toBe("ready");
    expect(lastRefineError(s)).toBe("The last refinement did not work. Search timed out.");
  });
  it("ready, shared and chosen", () => {
    expect(phaseOf(set())).toBe("ready");
    expect(phaseOf(shared())).toBe("shared");
    expect(phaseOf(shared({ status: "chosen", chosen_suggestion_id: option(2).id }))).toBe("chosen");
  });
  it("failure text is the server's reason, then last_error, then a plain fallback", () => {
    expect(failureText(set({ failure_reason: "No luck." }))).toBe("No luck.");
    expect(failureText(set({ failure_reason: null, last_error: "Timed out." }))).toBe("Timed out.");
    expect(failureText(set())).toBe(SUGGESTION_COPY.failedFallback);
  });
  it("shows only this version's options that were not removed, in order", () => {
    const s = set({ current_version: 2, suggestions: [option(2, { version: 2, position: 1 }), option(1, { version: 1 }), option(3, { version: 2, position: 0 }), option(4, { version: 2, removed: true, position: 2 })] });
    expect(visibleOptions(s).map((o) => o.title)).toEqual(["Option 3", "Option 2"]);
  });
  it("shows no options before the first run succeeds", () => {
    expect(visibleOptions(set({ current_version: 0 }))).toEqual([]);
  });
  it("finds the option that became the plan", () => {
    expect(chosenOption(shared({ status: "chosen", chosen_suggestion_id: option(2).id }))?.title).toBe("Option 2");
    expect(chosenOption(shared())).toBeNull();
  });
});

describe("who may do what", () => {
  it("the creator of a ready set may remove, refine and share, not choose or react", () => {
    expect(permissionsFor(set())).toMatchObject({
      canRemove: true, canRefine: true, canShare: true, canChoose: false, canReact: false, readOnly: false, refineBlocked: null, shareBlocked: null,
    });
  });
  it("a member never gets creator actions, and cannot see a reason for them", () => {
    expect(permissionsFor(shared({ is_creator: false }))).toEqual({
      canReact: true, canRemove: false, canRefine: false, refineBlocked: null, canShare: false, shareBlocked: null, canChoose: false, readOnly: false,
    });
  });
  it("once shared the creator can refine and choose but not remove or share again", () => {
    expect(permissionsFor(shared())).toMatchObject({ canRemove: false, canShare: false, canRefine: true, canChoose: true, canReact: true });
  });
  it("after choosing everything is read-only and the reason is given", () => {
    const p = permissionsFor(shared({ status: "chosen", chosen_suggestion_id: option(1).id }));
    expect(p).toMatchObject({ canReact: false, canRefine: false, canChoose: false, canRemove: false, readOnly: true });
    expect(p.refineBlocked).toBe(SUGGESTION_COPY.refineChosen);
  });
  it("a run in flight blocks refine, share, remove and choose, and says why", () => {
    const p = permissionsFor(set({ generating_version: 2 }));
    expect(p).toMatchObject({ canRefine: false, canShare: false, canRemove: false, refineBlocked: SUGGESTION_COPY.refineRunning, shareBlocked: SUGGESTION_COPY.shareBlockedRunning });
    expect(permissionsFor(shared({ generating_version: 2 })).canChoose).toBe(false);
  });
  it("refinements run out after five", () => {
    const p = permissionsFor(set({ refinements_used: 5, refinements_left: 0 }));
    expect(p.canRefine).toBe(false);
    expect(p.refineBlocked).toBe(SUGGESTION_COPY.refineUsedUp);
  });
  it("a set with every option removed cannot be shared but can be refined", () => {
    const p = permissionsFor(set({ suggestions: [option(1, { removed: true })] }));
    expect(p).toMatchObject({ canShare: false, canRefine: true, shareBlocked: SUGGESTION_COPY.shareBlockedEmpty });
  });
  it("a set whose last refinement failed cannot be shared until one works", () => {
    const p = permissionsFor(set({ status: "failed", last_error: "Timed out." }));
    expect(p).toMatchObject({ canShare: false, canRefine: true, shareBlocked: SUGGESTION_COPY.shareBlockedFailed });
  });
  it("a failed first run can be refined (tried again) but offers nothing else", () => {
    const p = permissionsFor(set({ status: "failed", current_version: 0, suggestions: [] }));
    expect(p).toMatchObject({ canRefine: true, canShare: false, canRemove: false, canChoose: false });
  });
});

describe("polling the review screen", () => {
  const running = set({ generating_version: 1, status: "generating", current_version: 0, suggestions: [] });
  const base = { set: running, active: true, startedAt: NOW, now: NOW + 1000, polls: 0, consecutiveErrors: 0 };
  it("polls while a run is in flight and the screen is in view", () => {
    expect(pollDecision(base)).toEqual({ poll: true, delayMs: POLL_FAST_MS, stop: null });
  });
  it("polls before the first response too", () => {
    expect(pollDecision({ ...base, set: null }).poll).toBe(true);
  });
  it("slows down after the first few polls", () => {
    expect(pollDecision({ ...base, polls: POLL_FAST_COUNT - 1 }).delayMs).toBe(POLL_FAST_MS);
    expect(pollDecision({ ...base, polls: POLL_FAST_COUNT }).delayMs).toBe(POLL_SLOW_MS);
  });
  it("stops when the screen loses focus or the app or tab is hidden, and resumes by itself", () => {
    expect(pollDecision({ ...base, active: false })).toMatchObject({ poll: false, stop: "inactive" });
  });
  it("stops when the run has settled", () => {
    for (const s of [set(), set({ status: "failed", current_version: 0, suggestions: [] }), shared()]) {
      expect(pollDecision({ ...base, set: s })).toMatchObject({ poll: false, stop: "settled" });
    }
  });
  it("a refine in flight is polled", () => {
    expect(pollDecision({ ...base, set: set({ generating_version: 2 }) }).poll).toBe(true);
  });
  it("gives up after sixteen minutes", () => {
    expect(pollDecision({ ...base, now: NOW + POLL_GIVE_UP_MS - 1 }).poll).toBe(true);
    expect(pollDecision({ ...base, now: NOW + POLL_GIVE_UP_MS })).toMatchObject({ poll: false, stop: "timeout" });
  });
  it("stops after repeated failures", () => {
    expect(pollDecision({ ...base, consecutiveErrors: POLL_MAX_ERRORS - 1 }).poll).toBe(true);
    expect(pollDecision({ ...base, consecutiveErrors: POLL_MAX_ERRORS })).toMatchObject({ poll: false, stop: "errors" });
  });
  it("a hidden screen is paused even when it also timed out", () => {
    expect(pollDecision({ ...base, active: false, now: NOW + POLL_GIVE_UP_MS * 2 }).stop).toBe("inactive");
  });
  it("is modest: no faster than every three seconds, cards no faster than every twenty", () => {
    expect(POLL_FAST_MS).toBeGreaterThanOrEqual(3000);
    expect(CARD_REFRESH_MS).toBeGreaterThanOrEqual(20_000);
  });
});

describe("announcements", () => {
  it("says when a run starts, finishes, fails and is shared", () => {
    const generating = set({ status: "generating", current_version: 0, generating_version: 1, suggestions: [] });
    expect(phaseAnnouncement(null, generating)).toBe("Searching and checking sources.");
    expect(phaseAnnouncement(generating, set())).toBe("W found 3 options.");
    expect(phaseAnnouncement(generating, set({ status: "failed", current_version: 0, suggestions: [] }))).toBe("W could not find options.");
    expect(phaseAnnouncement(set(), set({ generating_version: 2 }))).toBe("Searching and checking sources.");
    expect(phaseAnnouncement(set(), shared())).toBe("Shared with the group.");
    expect(phaseAnnouncement(set(), set())).toBeNull();
    expect(phaseAnnouncement(null, set())).toBeNull();
  });
  it("uses the singular for one option", () => {
    expect(copyFor.announceReady(1)).toBe("W found 1 option.");
  });
});

describe("refine", () => {
  it("counts what is left out of five", () => {
    expect(copyFor.refinementsLeft(5)).toBe("5 of 5 refinements left");
    expect(copyFor.refinementsLeft(0)).toBe("0 of 5 refinements left");
  });
  it("needs a prompt of 1 to 300 characters", () => {
    expect(checkRefine("   ")).toEqual({ ok: false, message: SUGGESTION_COPY.refineEmpty });
    expect(checkRefine("  Cheaper, and indoors ")).toEqual({ ok: true, prompt: "Cheaper, and indoors" });
    expect(checkRefine("x".repeat(300)).ok).toBe(true);
    expect(checkRefine("x".repeat(301)).ok).toBe(false);
  });
  it("shows a live character counter", () => {
    expect(copyFor.counter(12)).toBe("12/300");
  });
});

describe("reactions: optimistic update and rollback", () => {
  const a = option(1, { reactions: { up: 2, down: 1 }, my_reaction: null });
  const b = option(2, { reactions: { up: 0, down: 3 }, my_reaction: "down" });
  const loaded = (): ReactionState => reactionsReducer(initialReactions(), { type: "load", suggestions: [a, b] });

  it("a tap adds one, a tap on the other switches, a tap again clears", () => {
    expect(nextReaction(null, "up")).toBe("up");
    expect(nextReaction("up", "down")).toBe("down");
    expect(nextReaction("up", "up")).toBeNull();
    expect(withReaction({ up: 2, down: 1, mine: null }, "up")).toEqual({ up: 3, down: 1, mine: "up" });
    expect(withReaction({ up: 3, down: 1, mine: "up" }, "down")).toEqual({ up: 2, down: 2, mine: "down" });
    expect(withReaction({ up: 2, down: 2, mine: "down" }, null)).toEqual({ up: 2, down: 1, mine: null });
  });
  it("never counts below zero", () => {
    expect(withReaction({ up: 0, down: 0, mine: "up" }, null)).toEqual({ up: 0, down: 0, mine: null });
  });
  it("loads the server's counts and my reaction", () => {
    expect(loaded().entries[a.id]).toEqual({ up: 2, down: 1, mine: null });
    expect(loaded().entries[b.id]).toEqual({ up: 0, down: 3, mine: "down" });
  });
  it("applies a tap at once and remembers how it was", () => {
    const s = reactionsReducer(loaded(), { type: "tap", id: a.id, tapped: "up" });
    expect(s.entries[a.id]).toEqual({ up: 3, down: 1, mine: "up" });
    expect(s.pending[a.id]).toEqual({ up: 2, down: 1, mine: null });
  });
  it("settles on the server's answer", () => {
    let s = reactionsReducer(loaded(), { type: "tap", id: a.id, tapped: "up" });
    s = reactionsReducer(s, { type: "saved", id: a.id, reaction: "up", reactions: { up: 5, down: 1 } });
    expect(s.entries[a.id]).toEqual({ up: 5, down: 1, mine: "up" });
    expect(s.pending).toEqual({});
  });
  it("rolls back exactly when the call fails", () => {
    const before = loaded();
    let s = reactionsReducer(before, { type: "tap", id: b.id, tapped: "up" });
    expect(s.entries[b.id]).toEqual({ up: 1, down: 2, mine: "up" });
    s = reactionsReducer(s, { type: "failed", id: b.id });
    expect(s).toEqual(before);
  });
  it("ignores a second tap while the first is still on its way", () => {
    const first = reactionsReducer(loaded(), { type: "tap", id: a.id, tapped: "up" });
    expect(reactionsReducer(first, { type: "tap", id: a.id, tapped: "down" })).toBe(first);
  });
  it("lets other options be tapped meanwhile", () => {
    let s = reactionsReducer(loaded(), { type: "tap", id: a.id, tapped: "up" });
    s = reactionsReducer(s, { type: "tap", id: b.id, tapped: "down" });
    expect(s.entries[b.id]).toEqual({ up: 0, down: 2, mine: null });
  });
  it("a refresh does not undo a tap that is on its way, but updates everything else", () => {
    let s = reactionsReducer(loaded(), { type: "tap", id: a.id, tapped: "up" });
    s = reactionsReducer(s, { type: "load", suggestions: [{ ...a, reactions: { up: 2, down: 1 }, my_reaction: null }, { ...b, reactions: { up: 4, down: 4 }, my_reaction: null }] });
    expect(s.entries[a.id]).toEqual({ up: 3, down: 1, mine: "up" });
    expect(s.entries[b.id]).toEqual({ up: 4, down: 4, mine: null });
    expect(s.pending[a.id]).toBeDefined();
  });
  it("drops options that are no longer in the set", () => {
    const s = reactionsReducer(loaded(), { type: "load", suggestions: [b] });
    expect(Object.keys(s.entries)).toEqual([b.id]);
  });
  it("ignores answers for options it does not know", () => {
    const s = loaded();
    expect(reactionsReducer(s, { type: "saved", id: "nope", reaction: "up", reactions: { up: 1, down: 0 } })).toBe(s);
    expect(reactionsReducer(s, { type: "failed", id: "nope" })).toBe(s);
    expect(reactionsReducer(s, { type: "tap", id: "nope", tapped: "up" })).toBe(s);
  });
  it("names the option in each reaction's label", () => {
    expect(copyFor.goodIdeaLabel("Pickleball at Kallang")).toBe("Good idea: Pickleball at Kallang");
    expect(copyFor.notForMeLabel("Pickleball at Kallang")).toBe("Not for me: Pickleball at Kallang");
  });
});

describe("the chat card's message", () => {
  const meta = { card: "plan_suggestions", set_id: SET_ID, version: 2, option_count: 3 };
  it("renders a host message with the card meta", () => {
    expect(suggestionCardMeta({ kind: "host", meta, deleted: false })).toEqual(meta);
  });
  it("renders nothing special for other messages", () => {
    expect(suggestionCardMeta({ kind: "text", meta, deleted: false })).toBeNull();
    expect(suggestionCardMeta({ kind: "host", meta, deleted: true })).toBeNull();
    expect(suggestionCardMeta({ kind: "host", meta: {}, deleted: false })).toBeNull();
    expect(suggestionCardMeta({ kind: "host", meta: { ...meta, card: "other" }, deleted: false })).toBeNull();
    expect(suggestionCardMeta({ kind: "host", meta: { ...meta, set_id: "nope" }, deleted: false })).toBeNull();
    expect(suggestionCardMeta({ kind: "host", meta: { ...meta, version: 0 }, deleted: false })).toBeNull();
  });
});

describe("does the composer offer it?", () => {
  it("only when W is on for the group and the probe passed", () => {
    expect(showEntry(true, "ok")).toBe(true);
    expect(showEntry(false, "ok")).toBe(false);
    expect(showEntry(undefined, "ok")).toBe(false);
    expect(showEntry(true, "checking")).toBe(false);
    expect(showEntry(true, "unavailable")).toBe(false);
  });
  it("reads any failure of the probe as unavailable", () => {
    expect(probeOutcome(null)).toBe("ok");
    expect(probeOutcome(Object.assign(new Error("off"), { code: "plan_suggestions_disabled" }))).toBe("unavailable");
    expect(probeOutcome(new Error("network"))).toBe("unavailable");
  });
  it("knows which start errors mean it cannot run here", () => {
    for (const code of ["plan_suggestions_disabled", "assistant_disabled", "assistant_not_configured", "search_not_configured", "group_ai_disabled"]) {
      expect(isFeatureUnavailable({ code })).toBe(true);
    }
    for (const code of ["suggestion_daily_cap", "assistant_rate_limit", "invalid_body", "group_archived"]) expect(isFeatureUnavailable({ code })).toBe(false);
    expect(isFeatureUnavailable(new Error("x"))).toBe(false);
    expect(errorCode({ code: 5 })).toBeNull();
  });
  it("says each start error in plain words, and falls back to the server's message", () => {
    expect(suggestionErrorText({ code: "suggestion_daily_cap" })).toMatch(/tomorrow/);
    expect(suggestionErrorText({ code: "assistant_rate_limit" })).toMatch(/busy/);
    expect(suggestionErrorText(Object.assign(new Error("Disk on fire"), { code: "mystery" }))).toBe("Disk on fire");
    expect(suggestionErrorText("???")).toBe("Something went wrong. Try again.");
  });
});

describe("composer state to the start-set body", () => {
  function ready(o: Partial<ComposerState> = {}): ComposerState {
    return { ...chooseActivity(initialState(), "bowling"), selected: [FUTURE, "2026-12-06T11:00:00.000Z"], headcount: 5, budget: { kind: "chip", cents: 2000 }, ...o };
  }
  const nonce = "6b0c3f3e-7f55-4d1e-9a8a-0f5f3d7b3c11";

  it("carries the activity, times in order, headcount, budget cap in cents and the description", () => {
    const body = startBody(ready(), { description: "  Something chill near Tampines, ok with outdoors ", nonce }, NOW);
    expect(body).toEqual({
      description: "Something chill near Tampines, ok with outdoors",
      budget_cap_cents: 2000,
      headcount: 5,
      windows: [
        { start: FUTURE, end: "2026-12-05T04:00:00.000Z", preference: 0 },
        { start: "2026-12-06T11:00:00.000Z", end: "2026-12-06T13:00:00.000Z", preference: 1 },
      ],
      activity_hint: "Bowling",
      client_nonce: nonce,
    });
  });
  it("is accepted by the server's own schema", () => {
    expect(() => StartSuggestionSetSchema.parse(startBody(ready(), { description: "x", nonce }, NOW))).not.toThrow();
    expect(() => StartSuggestionSetSchema.parse(startBody(ready(), { description: "", nonce }, NOW))).not.toThrow();
  });
  it("omits a blank description rather than sending an empty one", () => {
    expect("description" in startBody(ready(), { description: "   ", nonce }, NOW)).toBe(false);
  });
  it("never sends more than 300 characters of description or 50 of activity", () => {
    expect(startBody(ready(), { description: "y".repeat(400), nonce }, NOW).description).toHaveLength(300);
    const long = ready({ activity: "z".repeat(50), activityMode: "other", otherText: "z".repeat(50) });
    expect((startBody(long, { description: "", nonce }, NOW).activity_hint ?? "").length).toBeLessThanOrEqual(50);
  });
  it("uses the Other amount in integer cents", () => {
    expect(startBody(ready({ budget: { kind: "other", text: "12.50" } }), { description: "", nonce }, NOW).budget_cap_cents).toBe(1250);
  });
  it("sends the budget even when the plan itself would be free", () => {
    expect(startBody(ready({ needsBooking: false }), { description: "", nonce }, NOW).budget_cap_cents).toBe(2000);
  });
  it("sends nothing about chat, names or limits", () => {
    const keys = Object.keys(startBody(ready(), { description: "", nonce }, NOW)).sort();
    expect(keys).toEqual(["activity_hint", "budget_cap_cents", "client_nonce", "headcount", "windows"]);
  });
  it("refuses an incomplete composer", () => {
    expect(() => startBody(initialState(), { description: "", nonce }, NOW)).toThrow();
    expect(validateStart(initialState(), NOW)?.step).toBe(1);
    expect(validateStart(ready({ selected: [] }), NOW)).toMatchObject({ step: 2, field: "windows" });
    expect(validateStart(ready({ selected: ["2020-01-01T10:00:00.000Z"] }), NOW)?.step).toBe(2);
    expect(validateStart(ready({ headcount: 0 }), NOW)).toMatchObject({ step: 3, field: "headcount" });
    expect(validateStart(ready({ budget: { kind: "other", text: "" } }), NOW)).toMatchObject({ step: 3, field: "budget" });
    expect(validateStart(ready({ budget: { kind: "other", text: "abc" } }), NOW)).toMatchObject({ step: 3, field: "budget" });
    expect(validateStart(ready(), NOW)).toBeNull();
  });
  it("keeps the nonce for an identical retry and changes it when anything changed", () => {
    const body = (headcount: number) => { const { client_nonce: _n, ...rest } = startBody(ready({ headcount }), { description: "a", nonce }, NOW); return rest; };
    const first = nonceFor(null, body(5), () => "n1");
    expect(first.nonce).toBe("n1");
    expect(nonceFor(first, body(5), () => "n2").nonce).toBe("n1");
    expect(nonceFor(first, body(6), () => "n2").nonce).toBe("n2");
  });
});

describe("turn an option into a plan", () => {
  const draft = { selected: [FUTURE], headcount: 4, needsBooking: true };
  it("prefills the headcount the API returned and asks for the rest", () => {
    expect(initialChooseDraft(set({ headcount: 6 }))).toEqual({ selected: [], headcount: 6, needsBooking: true });
    expect(initialChooseDraft(set({ headcount: 500 })).headcount).toBe(99);
  });
  it("asks for at least one time and a sane headcount", () => {
    expect(validateChoose({ ...draft, selected: [] }, NOW)).toMatch(/time/);
    expect(validateChoose({ ...draft, selected: ["2020-01-01T10:00:00.000Z"] }, NOW)).toMatch(/passed/);
    expect(validateChoose({ ...draft, headcount: 0 }, NOW)).toMatch(/between/);
    expect(validateChoose(draft, NOW)).toBeNull();
  });
  it("builds the body the API expects, times best first", () => {
    const body = chooseBody(option(2).id, { ...draft, selected: [FUTURE, "2026-12-06T11:00:00.000Z"], needsBooking: false }, NOW);
    expect(body).toEqual({
      suggestion_id: option(2).id,
      windows: [
        { start: FUTURE, end: "2026-12-05T04:00:00.000Z", preference: 0 },
        { start: "2026-12-06T11:00:00.000Z", end: "2026-12-06T13:00:00.000Z", preference: 1 },
      ],
      headcount: 4,
      needs_booking: false,
    });
    expect(() => ChooseSuggestionSchema.parse(body)).not.toThrow();
  });
  it("refuses to build from an incomplete draft", () => {
    expect(() => chooseBody(option(2).id, { ...draft, selected: [] }, NOW)).toThrow();
  });
  it("names the dates W was asked about", () => {
    expect(askedDates(["2026-12-05"])).toMatch(/Sat/);
    expect(askedDates([])).toBe("");
    expect(askedDates(["bad"])).toBe("");
  });
});

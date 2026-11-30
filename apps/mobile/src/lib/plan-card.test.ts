import { describe, expect, it } from "vitest";
import type { GroupPlanCards, PlanCard, PlanCardVote } from "@wibez/core";
import { REQUEST_STATUS_COPY } from "./format";
import {
  STALE_PLAN_NOTICE, VOTABLE_STATUSES, closedCardLabel, closedSummary, planMoney, canChangeTimes, cardsReducer, choiceOf, computeTally,
  displayChoice, displayVotes, initialCardsState, isVotable, mergePlanCards, optionCounts,
  prefsIntent, settledWindow, statusCopy, windowLabel, statusTone, tallySentence, tallyText, togglePref,
  voteIntent, votingClosedReason, withChoice, type CardsState, type Me,
} from "./plan-card";

const ME: Me = { id: "00000000-0000-4000-8000-000000000001", display_name: "Mei", avatar_url: null };
const ANA = "00000000-0000-4000-8000-000000000002";
const BO = "00000000-0000-4000-8000-000000000003";
const CY = "00000000-0000-4000-8000-000000000004";

const vote = (user_id: string, v: PlanCardVote["vote"], prefs: number[] = [], current_member = true): PlanCardVote => ({
  user_id, display_name: user_id.slice(-1), avatar_url: null, vote: v, window_prefs: prefs,
  voted_at: "2026-11-01T00:00:00.000Z", current_member,
});

const window = (day: number) => ({ start: `2026-12-0${day}T11:00:00.000Z`, end: `2026-12-0${day}T13:00:00.000Z`, preference: 1 });

function plan(id: string, overrides: Partial<PlanCard> = {}): PlanCard {
  return {
    id, group_id: "00000000-0000-4000-8000-0000000000aa", created_by: ME.id, source: "manual",
    activity_type: "bowling", title: `Plan ${id}`, description: null,
    preferred_windows: [window(1), window(2), window(3)], headcount_requested: 4, headcount_confirmed: 0,
    budget_per_head_cents: 2500, venue_preference: null, notes: null, needs_booking: true,
    priority_score: 0, status: "voting", admin_id: null, decline_reason: null, held_reason: null,
    created_at: "2026-11-01T02:00:00.000Z", queued_at: null, first_touched_at: null, resolved_at: null,
    updated_at: "2026-11-01T02:00:00.000Z", organiser_id: ME.id, version: 1, client_intent_id: null,
    selected_window_index: 0, organiser_name: "Mei", votes: [], ...overrides,
  };
}

const data = (plans: PlanCard[], member_count = 4): GroupPlanCards => ({ member_count, plans });
const loaded = (plans: PlanCard[], member_count = 4): CardsState =>
  cardsReducer(initialCardsState(ME), { type: "refreshed", data: data(plans, member_count), token: 0 });

describe("votable statuses", () => {
  it("mirror the API's VOTABLE set exactly", () => {
    expect([...VOTABLE_STATUSES].sort()).toEqual(["draft", "info_needed", "queued", "voting"]);
  });

  it.each(["draft", "voting", "queued", "info_needed"])("%s accepts votes and has no closed reason", (s) => {
    expect(isVotable(s)).toBe(true);
    expect(votingClosedReason(s)).toBeNull();
  });

  it.each(["under_review", "quoted", "accepted", "booked", "declined", "expired", "self_serve", "cancelled", "held"])(
    "%s refuses votes and says why in plain words", (s) => {
      expect(isVotable(s)).toBe(false);
      expect(votingClosedReason(s)).toMatch(/^Voting (has closed|is paused|is closed)/);
    });

  it("never calls a plan booked before it is", () => {
    for (const s of ["accepted", "quoted", "queued", "under_review", "self_serve"]) {
      expect(votingClosedReason(s) ?? "").not.toMatch(/is booked/);
    }
    expect(votingClosedReason("accepted")).toMatch(/isn't booked yet/);
  });

  it("only lets times change while the group is still choosing", () => {
    expect(canChangeTimes("draft")).toBe(true);
    expect(canChangeTimes("voting")).toBe(true);
    expect(canChangeTimes("queued")).toBe(false);
    expect(canChangeTimes("info_needed")).toBe(false);
  });
});

describe("status copy", () => {
  it("reuses the app's member-facing copy for every known status", () => {
    for (const [status, copy] of Object.entries(REQUEST_STATUS_COPY)) expect(statusCopy(status)).toBe(copy);
  });
  it("falls back to the raw status rather than inventing words", () => {
    expect(statusCopy("mystery")).toBe("mystery");
  });
  it("keeps coral out of status pills", () => {
    expect(statusTone("booked")).toBe("good");
    expect(statusTone("quoted")).toBe("warn");
    expect(statusTone("declined")).toBe("bad");
    expect(statusTone("voting")).toBe("neutral");
  });
});

describe("time labels", () => {
  it("shows Singapore time and drops the repeated date for a same-day option", () => {
    // 11:00Z is 7 pm in Singapore; 13:00Z is 9 pm.
    expect(windowLabel({ start: "2026-12-05T11:00:00.000Z", end: "2026-12-05T13:00:00.000Z" })).toBe("Sat 5 Dec, 7pm–9pm");
  });
  it("repeats the date when the option runs past midnight in Singapore", () => {
    expect(windowLabel({ start: "2026-12-05T14:00:00.000Z", end: "2026-12-05T17:00:00.000Z" })).toBe("Sat 5 Dec, 10pm – Sun 6 Dec, 1am");
  });
});

describe("settled window", () => {
  it("is null while the group is choosing or after the plan ended", () => {
    expect(settledWindow(plan("a", { status: "voting", selected_window_index: 1 }))).toBeNull();
    expect(settledWindow(plan("a", { status: "cancelled", selected_window_index: 1 }))).toBeNull();
  });
  it("is the selected index once the organiser confirmed the time, or the plan is booked", () => {
    expect(settledWindow(plan("a", { status: "queued", selected_window_index: 2, decided_at: "2026-11-30T00:00:00.000Z" }))).toBe(2);
    expect(settledWindow(plan("a", { status: "booked", selected_window_index: 0 }))).toBe(0);
  });
  it("is null for a plan queued without the organiser confirming a time (index 0 is only a default)", () => {
    expect(settledWindow(plan("a", { status: "queued", selected_window_index: 0, decided_at: null }))).toBeNull();
  });
  it("is null once the plan is closed, even after a confirmed time", () => {
    expect(settledWindow(plan("a", { status: "cancelled", selected_window_index: 1, decided_at: "2026-11-30T00:00:00.000Z" }))).toBeNull();
  });
  it("ignores an index the plan has no window for", () => {
    expect(settledWindow(plan("a", { status: "queued", preferred_windows: [], selected_window_index: 0, decided_at: "2026-11-30T00:00:00.000Z" }))).toBeNull();
  });
});

describe("tally", () => {
  it("never counts silence as a vote", () => {
    const t = computeTally([vote(ME.id, "in"), vote(ANA, "maybe")], 5);
    expect(t).toMatchObject({ in: 1, maybe: 1, out: 0, toVote: 3 });
    expect(tallyText(t)).toBe("1 in · 1 maybe · 3 to vote");
  });

  it("counts the group as it is now, leaving out people who left", () => {
    const t = computeTally([vote(ME.id, "in"), vote(ANA, "in", [], false)], 3);
    expect(t.in).toBe(1);
    expect(t.toVote).toBe(2);
    expect(t.inPeople.map((p) => p.id)).toEqual([ME.id]);
  });

  it("shows can't and drops zero parts, always keeping the in count", () => {
    expect(tallyText(computeTally([vote(ANA, "out")], 1))).toBe("0 in · 1 can't");
    expect(tallyText(computeTally([], 4))).toBe("0 in · 4 to vote");
  });

  it("stops counting who is still to vote once voting has closed", () => {
    const t = computeTally([vote(ME.id, "in")], 5, { open: false });
    expect(t.toVote).toBe(0);
    expect(tallyText(t)).toBe("1 in");
  });

  it("never reports a negative wait", () => {
    expect(computeTally([vote(ME.id, "in"), vote(ANA, "in")], 1).toVote).toBe(0);
  });

  it("reads as one sentence", () => {
    expect(tallySentence(computeTally([vote(ME.id, "in"), vote(ANA, "in"), vote(BO, "maybe"), vote(CY, "out")], 5)))
      .toBe("2 people in, 1 maybe, 1 can't make it and 1 still to vote.");
    expect(tallySentence(computeTally([vote(ME.id, "in")], 1))).toBe("1 person in.");
  });
});

describe("option counts", () => {
  it("counts each current member once per time they picked, ignoring can'ts", () => {
    const votes = [
      vote(ME.id, "in", [2, 0]), vote(ANA, "maybe", [0, 0]), vote(BO, "out", [1]), vote(CY, "in", [1], false),
    ];
    expect(optionCounts(votes, 3)).toEqual([2, 0, 1]);
  });
  it("ignores indexes the plan does not have", () => {
    expect(optionCounts([vote(ME.id, "in", [5, -1, 1])], 2)).toEqual([0, 1]);
  });
});

describe("choices", () => {
  it("orders times by tap and removes on a second tap", () => {
    expect(togglePref([], 2)).toEqual([2]);
    expect(togglePref([2], 0)).toEqual([2, 0]);
    expect(togglePref([2, 0, 1], 0)).toEqual([2, 1]);
  });

  it("reads and writes this member's vote without touching anyone else's", () => {
    const votes = [vote(ANA, "in", [1]), vote(ME.id, "maybe", [0])];
    expect(choiceOf(votes, ME.id)).toEqual({ vote: "maybe", prefs: [0] });
    expect(choiceOf(votes, BO)).toEqual({ vote: null, prefs: [] });
    const next = withChoice(votes, ME, { vote: "in", prefs: [2, 0] });
    expect(next.find((v) => v.user_id === ANA)).toEqual(votes[0]);
    expect(choiceOf(next, ME.id)).toEqual({ vote: "in", prefs: [2, 0] });
    expect(withChoice(votes, ME, { vote: null, prefs: [1] }).map((v) => v.user_id)).toEqual([ANA]);
  });
});

describe("cards reducer", () => {
  it("shows a pending vote at once and confirms it on success", () => {
    let s = loaded([plan("a", { votes: [vote(ANA, "in")] })]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [1] } });
    const e = s.plans.a!;
    expect(displayChoice(e, ME)).toEqual({ vote: "in", prefs: [1] });
    expect(computeTally(displayVotes(e, ME), 4).in).toBe(2);

    s = cardsReducer(s, { type: "succeeded", planId: "a" });
    expect(s.plans.a!.pending).toBeNull();
    expect(choiceOf(s.plans.a!.server.votes, ME.id)).toEqual({ vote: "in", prefs: [1] });
    expect(s.writeSeq).toBe(1);
  });

  it("rolls back to the server's answer and keeps an inline message on failure", () => {
    let s = loaded([plan("a", { votes: [vote(ME.id, "maybe", [0])] })]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "out", prefs: [0] } });
    s = cardsReducer(s, { type: "failed", planId: "a", notice: "Couldn't save your vote." });
    expect(displayChoice(s.plans.a!, ME)).toEqual({ vote: "maybe", prefs: [0] });
    expect(s.plans.a!.notice).toBe("Couldn't save your vote.");
    s = cardsReducer(s, { type: "dismiss", planId: "a" });
    expect(s.plans.a!.notice).toBeNull();
  });

  it("ignores a second submission while one is in flight", () => {
    let s = loaded([plan("a")]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [] } });
    const again = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "out", prefs: [] } });
    expect(again).toBe(s);
    expect(voteIntent(s.plans.a!, ME, "out")).toBeNull();
    expect(prefsIntent(s.plans.a!, ME, 1)).toBeNull();
  });

  it("keeps a pending choice when a refresh lands mid-flight, and takes everyone else's news", () => {
    let s = loaded([plan("a", { votes: [vote(ME.id, "maybe")] })]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [2] } });
    // The refresh still has the old vote, plus Ana's new one.
    s = cardsReducer(s, { type: "refreshed", token: s.writeSeq,
      data: data([plan("a", { votes: [vote(ME.id, "maybe"), vote(ANA, "in")] })]) });
    expect(displayChoice(s.plans.a!, ME)).toEqual({ vote: "in", prefs: [2] });
    expect(computeTally(displayVotes(s.plans.a!, ME), 4)).toMatchObject({ in: 2, maybe: 0 });
  });

  it("does not let a refresh sent before a confirmed vote undo it", () => {
    let s = loaded([plan("a", { votes: [vote(ME.id, "maybe")] })]);
    const token = s.writeSeq; // the poll goes out now...
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [] } });
    s = cardsReducer(s, { type: "succeeded", planId: "a" });
    // ...and comes back after the vote was confirmed, still showing "maybe".
    s = cardsReducer(s, { type: "refreshed", token, data: data([plan("a", { votes: [vote(ME.id, "maybe"), vote(BO, "out")] })]) });
    expect(displayChoice(s.plans.a!, ME).vote).toBe("in");
    expect(s.plans.a!.server.votes.find((v) => v.user_id === BO)?.vote).toBe("out");
    // A refresh sent after the write is the truth again, even if it disagrees.
    s = cardsReducer(s, { type: "refreshed", token: s.writeSeq, data: data([plan("a", { votes: [vote(ME.id, "out")] })]) });
    expect(displayChoice(s.plans.a!, ME).vote).toBe("out");
  });

  it("reloads the plan and asks for a fresh vote when the version is stale", () => {
    let s = loaded([plan("a", { version: 1, votes: [vote(ME.id, "in", [0])] })]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "maybe", prefs: [0] } });
    const fresh = plan("a", { version: 2, title: "Bowling, new time", votes: [] });
    s = cardsReducer(s, { type: "stale", planId: "a", plan: fresh });
    expect(s.plans.a!.server.version).toBe(2);
    expect(s.plans.a!.notice).toBe(STALE_PLAN_NOTICE);
    expect(displayChoice(s.plans.a!, ME)).toEqual({ vote: null, prefs: [] });
  });

  it("keeps several plans independent", () => {
    let s = loaded([plan("a"), plan("b")]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [] } });
    expect(s.plans.b!.pending).toBeNull();
    expect(voteIntent(s.plans.b!, ME, "in")).toEqual({ vote: "in", prefs: [] });
  });

  it("forgets everything on reset, so another account never sees this one's votes", () => {
    let s = loaded([plan("a")]);
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [] } });
    const other = { ...ME, id: ANA };
    s = cardsReducer(s, { type: "reset", me: other });
    expect(s).toEqual(initialCardsState(other));
  });

  it("drops plans the server no longer returns and records the order", () => {
    let s = loaded([plan("a"), plan("b")]);
    s = cardsReducer(s, { type: "refreshed", token: 0, data: data([plan("b")], 3) });
    expect(Object.keys(s.plans)).toEqual(["b"]);
    expect(s.order).toEqual(["b"]);
    expect(s.memberCount).toBe(3);
  });
});

describe("intents", () => {
  it("does nothing for the already-selected vote", () => {
    const s = loaded([plan("a", { votes: [vote(ME.id, "in", [1])] })]);
    expect(voteIntent(s.plans.a!, ME, "in")).toBeNull();
  });

  it("sends the member's times with a new vote", () => {
    const s = loaded([plan("a", { votes: [vote(ME.id, "in", [2, 1])] })]);
    expect(voteIntent(s.plans.a!, ME, "maybe")).toEqual({ vote: "maybe", prefs: [2, 1] });
  });

  it("sends the member's vote with new times", () => {
    const s = loaded([plan("a", { votes: [vote(ME.id, "maybe", [2])] })]);
    expect(prefsIntent(s.plans.a!, ME, 0)).toEqual({ kind: "send", choice: { vote: "maybe", prefs: [2, 0] } });
  });

  it("keeps times as a local draft until the member votes, then sends them", () => {
    let s = loaded([plan("a")]);
    const intent = prefsIntent(s.plans.a!, ME, 1);
    expect(intent).toEqual({ kind: "draft", prefs: [1] });
    s = cardsReducer(s, { type: "draftPrefs", planId: "a", prefs: [1] });
    expect(displayChoice(s.plans.a!, ME)).toEqual({ vote: null, prefs: [1] });
    // A draft is not a vote: nobody is counted.
    expect(computeTally(displayVotes(s.plans.a!, ME), 4).toVote).toBe(4);
    expect(voteIntent(s.plans.a!, ME, "in")).toEqual({ vote: "in", prefs: [1] });
    s = cardsReducer(s, { type: "submit", planId: "a", choice: { vote: "in", prefs: [1] } });
    s = cardsReducer(s, { type: "succeeded", planId: "a" });
    expect(s.plans.a!.draftPrefs).toBeNull();
    expect(displayChoice(s.plans.a!, ME)).toEqual({ vote: "in", prefs: [1] });
  });

  it("refuses a submit without a vote", () => {
    const s = loaded([plan("a")]);
    expect(cardsReducer(s, { type: "submit", planId: "a", choice: { vote: null, prefs: [1] } })).toBe(s);
  });

  it("offers nothing outside the votable statuses or once times are settled", () => {
    const closed = loaded([plan("a", { status: "booked", votes: [vote(ME.id, "in")] })]);
    expect(voteIntent(closed.plans.a!, ME, "out")).toBeNull();
    expect(prefsIntent(closed.plans.a!, ME, 1)).toBeNull();
    const queued = loaded([plan("a", { status: "queued", votes: [vote(ME.id, "maybe", [1])] })]);
    expect(voteIntent(queued.plans.a!, ME, "in")).toEqual({ vote: "in", prefs: [1] });
    expect(prefsIntent(queued.plans.a!, ME, 0)).toBeNull();
    expect(prefsIntent(loaded([plan("a")]).plans.a!, ME, 7)).toBeNull();
  });
});

describe("merging cards into the message stream", () => {
  const row = (id: string, created_at: string, extra: Partial<{ dayBreak: boolean; firstOfBurst: boolean; lastOfBurst: boolean }> = {}) =>
    ({ message: { id, created_at }, dayBreak: false, firstOfBurst: false, lastOfBurst: false, ...extra });
  const keys = (items: { key: string }[]) => items.map((i) => i.key);

  it("places each card at the moment its plan was created", () => {
    const rows = [row("m1", "2026-11-01T01:00:00Z"), row("m2", "2026-11-01T03:00:00Z"), row("m3", "2026-11-01T05:00:00Z")];
    const items = mergePlanCards(rows, [
      { id: "late", created_at: "2026-11-01T06:00:00Z" },
      { id: "mid", created_at: "2026-11-01T04:00:00Z" },
      { id: "early", created_at: "2026-11-01T02:00:00Z" },
    ], { complete: true });
    expect(keys(items)).toEqual(["m1", "plan-early", "m2", "plan-mid", "m3", "plan-late"]);
  });

  it("is stable on ties: messages first, then plans by id", () => {
    const rows = [row("m1", "2026-11-01T02:00:00Z")];
    const plans = [{ id: "b", created_at: "2026-11-01T02:00:00Z" }, { id: "a", created_at: "2026-11-01T02:00:00Z" }];
    const first = keys(mergePlanCards(rows, plans, { complete: true }));
    expect(first).toEqual(["m1", "plan-a", "plan-b"]);
    expect(keys(mergePlanCards(rows, [...plans].reverse(), { complete: true }))).toEqual(first);
  });

  it("holds back cards older than the loaded history until it is complete", () => {
    const rows = [row("m1", "2026-11-02T01:00:00Z")];
    const plans = [{ id: "old", created_at: "2026-11-01T01:00:00Z" }, { id: "new", created_at: "2026-11-02T02:00:00Z" }];
    expect(keys(mergePlanCards(rows, plans, { complete: false }))).toEqual(["m1", "plan-new"]);
    expect(keys(mergePlanCards(rows, plans, { complete: true }))).toEqual(["plan-old", "m1", "plan-new"]);
  });

  it("shows every card in a chat with no messages", () => {
    expect(keys(mergePlanCards([], [{ id: "a", created_at: "2026-11-01T01:00:00Z" }], { complete: false })))
      .toEqual(["plan-a"]);
  });

  it("recomputes day breaks and bursts around cards", () => {
    const rows = [
      row("m1", "2026-11-01T01:00:00Z", { dayBreak: true, firstOfBurst: true }),
      row("m2", "2026-11-01T01:01:00Z"),
      row("m3", "2026-11-05T01:00:00Z", { dayBreak: true, firstOfBurst: true, lastOfBurst: true }),
    ];
    const items = mergePlanCards(rows, [
      { id: "same", created_at: "2026-11-01T01:00:30Z" },
      { id: "newday", created_at: "2026-11-04T01:00:00Z" },
    ], { complete: true });
    const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
    expect(keys(items)).toEqual(["m1", "plan-same", "m2", "plan-newday", "m3"]);
    expect(byKey["plan-same"]).toMatchObject({ dayBreak: false });
    expect(byKey["plan-newday"]).toMatchObject({ dayBreak: true });
    // m3 is on a different day from the card before it, so it keeps its divider.
    const m1 = byKey.m1 as Extract<(typeof items)[number], { type: "message" }>;
    const m2 = byKey.m2 as Extract<(typeof items)[number], { type: "message" }>;
    const m3 = byKey.m3 as Extract<(typeof items)[number], { type: "message" }>;
    expect(m1.row).toMatchObject({ dayBreak: true, lastOfBurst: true });
    expect(m2.row).toMatchObject({ dayBreak: false, firstOfBurst: true });
    expect(m3.row.dayBreak).toBe(true);
  });

  it("moves a day divider onto a card that opens the day", () => {
    const rows = [row("m1", "2026-11-01T01:00:00Z", { dayBreak: true }), row("m2", "2026-11-03T07:00:00Z", { dayBreak: true })];
    const items = mergePlanCards(rows, [{ id: "a", created_at: "2026-11-03T06:00:00Z" }], { complete: true });
    const [, card, m2] = items;
    expect(card).toMatchObject({ type: "plan", dayBreak: true });
    expect(m2!.type === "message" && m2!.row.dayBreak).toBe(false);
  });
});

describe("planMoney", () => {
  it("drops cents only when they are zero", () => {
    expect(planMoney(0)).toBe("S$0");
    expect(planMoney(1400)).toBe("S$14");
    expect(planMoney(1250)).toBe("S$12.50");
    expect(planMoney(100000)).toBe("S$1,000");
    expect(planMoney(5)).toBe("S$0.05");
    expect(planMoney(1999)).toBe("S$19.99");
  });
});

describe("closedSummary", () => {
  const tally = { in: 5, maybe: 0, out: 0, toVote: 2, inPeople: [] };
  const closed = (over: Partial<PlanCard> = {}) => plan("c", { status: "expired", ...over });

  it("says what the member did, then the count", () => {
    expect(closedSummary(closed(), { vote: "in", prefs: [] }, tally)).toBe("You were in · 5 in");
    expect(closedSummary(closed(), { vote: "maybe", prefs: [] }, { ...tally, in: 4, maybe: 1 })).toBe("You said maybe · 4 in · 1 maybe");
    expect(closedSummary(closed(), { vote: "out", prefs: [] }, { ...tally, in: 3 })).toBe("You couldn't make it · 3 in");
    expect(closedSummary(closed(), { vote: null, prefs: [] }, tally)).toBe("You didn't vote · 5 in");
  });

  it("never says anyone is still to vote", () => {
    expect(closedSummary(closed(), NO_CHOICE_FOR_TEST, tally)).not.toContain("to vote");
  });

  it("appends the chosen time in Singapore time", () => {
    const booked = closed({ status: "booked", selected_window_index: 1 });
    const line = closedSummary(booked, { vote: "in", prefs: [] }, tally);
    expect(line.startsWith("You were in · 5 in · ")).toBe(true);
    expect(line).toMatch(/Wed.*2 Dec.*7:00 pm/);
  });

  it("adds no time when nothing was chosen", () => {
    expect(closedSummary(closed({ status: "cancelled" }), { vote: "in", prefs: [] }, tally)).toBe("You were in · 5 in");
  });
});

describe("closedCardLabel", () => {
  it("reads as one sentence", () => {
    expect(closedCardLabel("Bowling", "expired", "You were in · 5 in")).toBe(`Bowling. ${statusCopy("expired")}. You were in, 5 in.`);
  });
});

const NO_CHOICE_FOR_TEST = { vote: null, prefs: [] };

describe("the status of an accepted quote", () => {
  it("says whether payment has arrived only when that is known", () => {
    expect(statusCopy("accepted", false)).toBe("Quote accepted · waiting for payment");
    expect(statusCopy("accepted", true)).toBe("Paid · booking next");
    expect(statusCopy("accepted")).toBe("Quote accepted · not booked yet");
    expect(statusCopy("booked", true)).toBe("Booked");
    expect(closedCardLabel("Bowling", "accepted", "3 in", true)).toBe("Bowling. Paid · booking next. 3 in.");
  });
});

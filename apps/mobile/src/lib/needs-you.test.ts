import { describe, expect, it } from "vitest";
import type { GroupSummary, PlanNeedingVote, PlansNeedingVote } from "@wibez/core";
import {
  ANSWERS, STALE_ROW_NOTICE, VISIBLE_ROWS, answerLabel, answeredText, confirmation, createChoice,
  initialNeedsYou, memberCountLabel, moreRow, waitingInGroup, waitingLabel, IN_CHAT_ROWS, needsYouReducer, pendingCount, rowTime, rowView, visibleIds,
  type NeedsYouAction, type NeedsYouState,
} from "./needs-you";

const NOW = Date.parse("2026-11-16T04:00:00.000Z"); // Mon 16 Nov, noon in Singapore
const win = (startIso: string, endIso: string) => ({ start: startIso, end: endIso, preference: 1 });
// Saturday 21 Nov, 7pm–9pm Singapore.
const SAT = win("2026-11-21T11:00:00.000Z", "2026-11-21T13:00:00.000Z");
const FRI = win("2026-11-20T11:00:00.000Z", "2026-11-20T13:00:00.000Z");
const LAST_WEEK = win("2026-11-09T11:00:00.000Z", "2026-11-09T13:00:00.000Z");

const GROUP = "00000000-0000-4000-8000-0000000000aa";
const plan = (n: number, over: Partial<PlanNeedingVote> = {}): PlanNeedingVote => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, title: `Plan ${n}`, version: 1,
  group_id: GROUP, group_name: "Climbers", organiser_name: "Ana", budget_per_head_cents: 2500,
  preferred_windows: [SAT], in_count: 0, maybe_count: 0, out_count: 0, member_count: 5, ...over,
});
const list = (plans: PlanNeedingVote[], total = plans.length): PlansNeedingVote => ({ total, plans });
const run = (actions: NeedsYouAction[], from: NeedsYouState = initialNeedsYou) =>
  actions.reduce(needsYouReducer, from);

describe("rowTime", () => {
  it("shows the soonest option that has not finished, in Singapore time", () => {
    const t = rowTime([SAT, FRI], NOW);
    expect(t).toMatchObject({ kind: "upcoming", index: 1, weekday: "Friday", label: "Fri 20 Nov, 7pm–9pm" });
  });
  it("skips options that are over", () => {
    expect(rowTime([LAST_WEEK, SAT], NOW)).toMatchObject({ kind: "upcoming", index: 1, weekday: "Saturday" });
  });
  it("counts an option still under way as upcoming", () => {
    const now = Date.parse("2026-11-21T12:00:00.000Z");
    expect(rowTime([SAT], now).kind).toBe("upcoming");
  });
  it("treats an option that ends exactly now as over", () => {
    expect(rowTime([SAT], Date.parse(SAT.end)).kind).toBe("past");
  });
  it("says so when every option has passed, and when there are none", () => {
    expect(rowTime([LAST_WEEK], NOW)).toEqual({ kind: "past", label: "Times have passed" });
    expect(rowTime([], NOW)).toEqual({ kind: "none", label: "No times yet" });
  });
  it("names the weekday by Singapore time, not UTC", () => {
    // 11pm Saturday in Singapore is 3pm Saturday UTC; 1am Sunday in Singapore is still Saturday UTC.
    const lateNight = win("2026-11-21T17:30:00.000Z", "2026-11-21T19:00:00.000Z");
    expect(rowTime([lateNight], NOW)).toMatchObject({ weekday: "Sunday", label: "Sun 22 Nov, 1:30am–3am" });
  });
  it("keeps the earlier-listed option on a tie", () => {
    expect(rowTime([SAT, { ...SAT }], NOW)).toMatchObject({ index: 0 });
  });
});

describe("row text", () => {
  it("lists only the answers that exist", () => {
    expect(answeredText({ in_count: 2, maybe_count: 1, out_count: 0 })).toBe("2 in · 1 maybe");
    expect(answeredText({ in_count: 0, maybe_count: 0, out_count: 3 })).toBe("3 can't");
    expect(answeredText({ in_count: 0, maybe_count: 0, out_count: 0 })).toBe("No answers yet");
  });
  it("builds the row view", () => {
    const v = rowView(plan(1, { title: "Badminton", in_count: 2 }), NOW);
    expect(v).toMatchObject({ title: "Badminton", groupName: "Climbers", answered: "2 in" });
    expect(v.time.label).toBe("Sat 21 Nov, 7pm–9pm");
    expect(v.openLabel).toBe("Open Badminton in Climbers. Sat 21 Nov, 7pm–9pm. 2 in.");
  });
  it("gives each answer button a name that carries the plan and day", () => {
    const t = rowTime([SAT], NOW);
    expect(answerLabel("in", "Badminton", t)).toBe("In for Badminton on Saturday");
    expect(answerLabel("maybe", "Badminton", t)).toBe("Maybe for Badminton on Saturday");
    expect(answerLabel("out", "Badminton", t)).toBe("Can't make it to Badminton on Saturday");
    expect(answerLabel("in", "Badminton", rowTime([], NOW))).toBe("In for Badminton");
    expect(ANSWERS.map((a) => a.label)).toEqual(["In", "Maybe", "Can't"]);
  });
  it("words the confirmation for each answer", () => {
    expect(confirmation("in", "Badminton")).toBe("You're in for Badminton");
    expect(confirmation("maybe", "Badminton")).toBe("Marked maybe");
    expect(confirmation("out", "Badminton")).toBe("Marked can't make it");
  });
});

describe("needsYouReducer", () => {
  const [a, b, c, d] = [plan(1), plan(2), plan(3), plan(4)];
  const loaded = run([{ type: "loaded", data: list([a, b, c]) }]);

  it("loads rows in the server's order", () => {
    expect(loaded.order).toEqual([a.id, b.id, c.id]);
    expect(loaded.loaded).toBe(true);
    expect(pendingCount(loaded)).toBe(3);
  });

  it("answers optimistically, then confirms", () => {
    const sending = run([{ type: "submit", planId: a.id, vote: "in" }], loaded);
    expect(sending.rows[a.id]!.phase).toEqual({ kind: "sending", vote: "in" });
    const done = run([{ type: "succeeded", planId: a.id }], sending);
    expect(done.rows[a.id]!.phase).toEqual({ kind: "done", vote: "in" });
  });

  it("ignores a second tap while one answer is on its way", () => {
    const sending = run([{ type: "submit", planId: a.id, vote: "in" }], loaded);
    expect(needsYouReducer(sending, { type: "submit", planId: a.id, vote: "out" })).toBe(sending);
  });

  it("rolls back a failed answer to the untouched row with a notice", () => {
    const failed = run([
      { type: "submit", planId: a.id, vote: "in" },
      { type: "failed", planId: a.id, notice: "Your answer wasn't saved." },
    ], loaded);
    expect(failed.rows[a.id]).toMatchObject({ phase: { kind: "idle" }, notice: "Your answer wasn't saved.", plan: a });
    // And the member can try again.
    expect(run([{ type: "submit", planId: a.id, vote: "in" }], failed).rows[a.id]!.phase.kind).toBe("sending");
  });

  it("takes the fresh plan on a stale version and stops answering from the strip", () => {
    const fresh = { ...a, version: 2, title: "Plan 1, new time" };
    const stale = run([
      { type: "submit", planId: a.id, vote: "in" },
      { type: "stale", planId: a.id, plan: fresh },
    ], loaded);
    expect(stale.rows[a.id]).toMatchObject({ phase: { kind: "idle" }, notice: STALE_ROW_NOTICE, stale: true, plan: fresh });
    expect(needsYouReducer(stale, { type: "submit", planId: a.id, vote: "in" })).toBe(stale);
    // A later refresh keeps the notice rather than quietly re-enabling the buttons.
    const again = needsYouReducer(stale, { type: "loaded", data: list([fresh, b, c]) });
    expect(again.rows[a.id]).toMatchObject({ stale: true, notice: STALE_ROW_NOTICE });
  });

  it("keeps the old row when the fresh plan could not be fetched", () => {
    const stale = run([{ type: "stale", planId: a.id, plan: null }], loaded);
    expect(stale.rows[a.id]).toMatchObject({ plan: a, stale: true });
  });

  it("keeps a confirmation on screen when a refresh no longer lists the plan", () => {
    const done = run([
      { type: "submit", planId: b.id, vote: "maybe" },
      { type: "succeeded", planId: b.id },
      { type: "loaded", data: list([a, c]) },
    ], loaded);
    expect(done.order).toEqual([a.id, b.id, c.id]);
    expect(done.rows[b.id]!.phase).toEqual({ kind: "done", vote: "maybe" });
  });

  it("does not let a refresh overwrite a row that is mid-answer", () => {
    const sending = run([{ type: "submit", planId: a.id, vote: "in" }], loaded);
    const after = needsYouReducer(sending, { type: "loaded", data: list([{ ...a, in_count: 4 }, b, c]) });
    expect(after.rows[a.id]).toBe(sending.rows[a.id]);
  });

  it("drops an idle row the server no longer lists", () => {
    const after = needsYouReducer(loaded, { type: "loaded", data: list([a, c]) });
    expect(after.order).toEqual([a.id, c.id]);
    expect(after.rows[b.id]).toBeUndefined();
  });

  it("collapses a confirmed row and then removes it, counting it out", () => {
    const done = run([
      { type: "submit", planId: a.id, vote: "in" },
      { type: "succeeded", planId: a.id },
    ], loaded);
    expect(pendingCount(done)).toBe(3);
    const collapsing = needsYouReducer(done, { type: "collapse", planId: a.id });
    expect(collapsing.rows[a.id]!.phase.kind).toBe("collapsing");
    expect(pendingCount(collapsing)).toBe(2);
    const gone = needsYouReducer(collapsing, { type: "remove", planId: a.id });
    expect(gone.order).toEqual([b.id, c.id]);
    expect(gone.rows[a.id]).toBeUndefined();
  });

  it("only collapses a row that has been confirmed", () => {
    expect(needsYouReducer(loaded, { type: "collapse", planId: a.id })).toEqual(loaded);
  });

  it("never brings back a plan answered here from a late, older response", () => {
    const gone = run([
      { type: "submit", planId: a.id, vote: "in" }, { type: "succeeded", planId: a.id },
      { type: "collapse", planId: a.id }, { type: "remove", planId: a.id },
      { type: "loaded", data: list([a, b, c]) },
    ], loaded);
    expect(gone.order).toEqual([b.id, c.id]);
  });

  it("counts waiting plans the server did not return", () => {
    const many = run([{ type: "loaded", data: list([a, b, c, d], 14) }]);
    expect(many.beyond).toBe(10);
    expect(pendingCount(many)).toBe(14);
  });

  it("forgets everything for a different member", () => {
    expect(needsYouReducer(loaded, { type: "reset" })).toEqual(initialNeedsYou);
  });

  it("ignores actions for rows it does not have", () => {
    for (const action of [
      { type: "succeeded", planId: "x" }, { type: "failed", planId: "x", notice: "n" },
      { type: "collapse", planId: "x" }, { type: "remove", planId: "x" },
    ] as NeedsYouAction[]) expect(needsYouReducer(loaded, action)).toBe(loaded);
  });
});

describe("the N more row", () => {
  const ids = ["a", "b", "c", "d", "e"];
  it("shows three rows until expanded", () => {
    expect(VISIBLE_ROWS).toBe(3);
    expect(visibleIds(ids, false)).toEqual(["a", "b", "c"]);
    expect(visibleIds(ids, true)).toEqual(ids);
    expect(visibleIds(["a"], false)).toEqual(["a"]);
  });
  it("offers nothing when everything fits", () => {
    expect(moreRow(3, 0, false)).toBeNull();
    expect(moreRow(2, 0, true)).toBeNull();
  });
  it("counts hidden rows and unreturned plans in 'N more'", () => {
    expect(moreRow(5, 0, false)).toEqual({ kind: "expand", label: "2 more" });
    expect(moreRow(10, 4, false)).toEqual({ kind: "expand", label: "11 more" });
    expect(moreRow(3, 2, false)).toEqual({ kind: "expand", label: "2 more" });
  });
  it("once expanded, only mentions plans beyond the ten returned, and does not expand again", () => {
    expect(moreRow(10, 4, true)).toEqual({ kind: "beyond", label: "4 more in your chats" });
  });
});

describe("createChoice", () => {
  const group = (id: string, over: Partial<GroupSummary> = {}) =>
    ({ id, name: `Group ${id}`, member_count: 3, archived_at: null, ...over }) as GroupSummary;
  it("says a group comes first when there are none", () => {
    expect(createChoice([])).toEqual({ kind: "none" });
  });
  it("goes straight to the one eligible group", () => {
    const g = group("a");
    expect(createChoice([g])).toEqual({ kind: "single", group: g });
  });
  it("asks which when there are several", () => {
    const gs = [group("a"), group("b")];
    expect(createChoice(gs)).toEqual({ kind: "pick", groups: gs });
  });
  it("ignores archived groups, so one live group among archived ones is still a straight line", () => {
    const live = group("a");
    const archived = group("b", { archived_at: "2026-10-01T00:00:00.000Z" });
    expect(createChoice([archived, live])).toEqual({ kind: "single", group: live });
    expect(createChoice([archived])).toEqual({ kind: "none" });
  });
  it("pluralises member counts", () => {
    expect(memberCountLabel(1)).toBe("1 member");
    expect(memberCountLabel(4)).toBe("4 members");
  });
});

describe("plans waiting for you, under each chat", () => {
  const OTHER = "00000000-0000-4000-8000-0000000000bb";
  const [a, b, c, d] = [plan(1), plan(2, { group_id: OTHER, group_name: "Divers" }), plan(3), plan(4)];
  const state = run([{ type: "loaded", data: list([a, b, c, d]) }]);

  it("keeps each chat's own plans in the server's order, at most two shown", () => {
    expect(IN_CHAT_ROWS).toBe(2);
    expect(waitingInGroup(state, GROUP)).toEqual({ shown: [a.id, c.id], more: 1 });
    expect(waitingInGroup(state, OTHER)).toEqual({ shown: [b.id], more: 0 });
    expect(waitingInGroup(state, "00000000-0000-4000-8000-0000000000cc")).toEqual({ shown: [], more: 0 });
  });

  it("keeps an answered plan in place until it folds away", () => {
    const answered = run([{ type: "submit", planId: a.id, vote: "in" }, { type: "succeeded", planId: a.id }], state);
    expect(waitingInGroup(answered, GROUP).shown[0]).toBe(a.id);
  });
});

describe("the waiting line under a chat", () => {
  it("counts the plans waiting for your answer, in words", () => {
    expect(waitingLabel(1)).toBe("1 plan waiting for you");
    expect(waitingLabel(3)).toBe("3 plans waiting for you");
  });
});

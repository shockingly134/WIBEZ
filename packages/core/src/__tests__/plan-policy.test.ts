import { describe, expect, it } from "vitest";
import {
  CANCELLABLE_STATUSES, CONFIRMED_STATUSES, UPCOMING_STATUSES, PLAN_DEFAULT_DURATION_MS, REBOOKABLE_STATUSES, VOTABLE_STATUSES,
  canCancel, canEditPlan, canRebook, canVote, chosenTime, countsCurrentMembers, isActivePlan, isStewardRole, isUpcoming, planStage, timeOptions, withDefaultEnd,
} from "../plan-policy";

const NOW = Date.parse("2026-12-01T04:00:00Z");
const at = (iso: string) => Date.parse(iso);
const windows = [
  { start: "2026-12-05T11:00:00Z", end: "2026-12-05T13:00:00Z" },
  { start: "2026-12-06T11:00:00Z", end: "2026-12-06T13:00:00Z" },
];
const plan = (over: Record<string, unknown> = {}) => ({
  status: "voting", decided_at: null, preferred_windows: windows, selected_window_index: 1, ...over,
});

describe("stage: where a plan is in its life", () => {
  it.each([
    ["draft", "plan"], ["voting", "review"],
    ["queued", "review"], ["under_review", "review"], ["info_needed", "review"], ["held", "review"],
    ["quoted", "quote"],
    ["cancelled", "cancelled"], ["declined", "cancelled"], ["expired", "cancelled"],
  ])("%s is %s", (status, stage) => {
    expect(planStage(plan({ status }), NOW)).toBe(stage);
  });

  it("an accepted quote reaches Finalised for payment and stays there until booked", () => {
    expect(planStage(plan({ status: "accepted" }), NOW)).toBe("finalised");
    expect(planStage(plan({ status: "accepted", paid: false }), NOW)).toBe("finalised");
    expect(planStage(plan({ status: "accepted", paid: true }), NOW)).toBe("finalised");
  });

  it("confirmed booking details reach Confirmed before a quote is published", () => {
    for (const status of ["queued", "under_review", "info_needed", "held"]) {
      expect(planStage(plan({ status, decided_at: "2026-11-30T00:00:00Z" }), NOW)).toBe("confirmed");
    }
  });

  it("a plan with no booking is confirmed by its organiser", () => {
    expect(planStage(plan({ status: "self_serve" }), NOW)).toBe("confirmed");
  });

  it("booked and confirmed plans become Completed once their chosen time has ended", () => {
    expect(planStage(plan({ status: "booked" }), NOW)).toBe("booked");
    expect(planStage(plan({ status: "booked" }), at("2026-12-06T13:00:00Z"))).toBe("completed");
    expect(planStage(plan({ status: "self_serve" }), at("2026-12-06T13:00:01Z"))).toBe("completed");
  });

  it("an unknown status is never silently treated as confirmed", () => {
    expect(planStage(plan({ status: "something_new" }), NOW)).toBe("plan");
  });
});

describe("chosen time", () => {
  it("is none while the group is still choosing, even though index 0 exists", () => {
    expect(chosenTime(plan({ status: "voting", selected_window_index: 0 }))).toBeNull();
  });

  it("is none for a plan submitted without the organiser confirming a time", () => {
    // The old /submit path queues a plan without /decide, so selected_window_index is just its default.
    expect(chosenTime(plan({ status: "queued", decided_at: null, selected_window_index: 0 }))).toBeNull();
  });

  it("is the selected option once the organiser confirmed it", () => {
    expect(chosenTime(plan({ status: "queued", decided_at: "2026-11-30T00:00:00Z" })))
      .toEqual({ start: at(windows[1]!.start), end: at(windows[1]!.end) });
  });

  it("is none once the plan is closed, even if a time was confirmed before", () => {
    for (const status of ["cancelled", "declined", "expired"]) {
      expect(chosenTime(plan({ status, decided_at: "2026-11-30T00:00:00Z" }))).toBeNull();
    }
  });

  it("is the selected option for accepted, booked and no-booking plans", () => {
    for (const status of ["accepted", "booked", "self_serve"]) {
      expect(chosenTime(plan({ status }))?.start).toBe(at(windows[1]!.start));
    }
  });

  it("reports an end it cannot read as unknown instead of inventing one", () => {
    const p = plan({ status: "booked", selected_window_index: 0, preferred_windows: [{ start: "2026-12-05T11:00:00Z" }] });
    expect(chosenTime(p)).toEqual({ start: at("2026-12-05T11:00:00Z"), end: null });
    expect(chosenTime(plan({ status: "booked", selected_window_index: 0, preferred_windows: [{ start: "2026-12-05T11:00:00Z", end: "2026-12-05T10:00:00Z" }] })))
      .toEqual({ start: at("2026-12-05T11:00:00Z"), end: null });
  });

  it("is none when the selected option is missing or unreadable", () => {
    expect(chosenTime(plan({ status: "booked", selected_window_index: 5 }))).toBeNull();
    expect(chosenTime(plan({ status: "booked", selected_window_index: 0, preferred_windows: [{ start: "soon" }] }))).toBeNull();
    expect(chosenTime(plan({ status: "booked", preferred_windows: "not a list" }))).toBeNull();
  });

  it("lists every readable option while the group is choosing", () => {
    expect(timeOptions(plan()).map((w) => w.start)).toEqual(windows.map((w) => at(w.start)));
  });

  it("fills an unknown end with the one shared default only when a caller asks", () => {
    expect(PLAN_DEFAULT_DURATION_MS).toBe(2 * 60 * 60_000);
    expect(withDefaultEnd({ start: 0, end: null })).toEqual({ start: 0, end: PLAN_DEFAULT_DURATION_MS });
    expect(withDefaultEnd({ start: 0, end: 5 })).toEqual({ start: 0, end: 5 });
  });
});

describe("upcoming plans (Home)", () => {
  it("are booked plans and confirmed no-booking plans that have not ended", () => {
    expect(isUpcoming(plan({ status: "booked" }), NOW)).toBe(true);
    expect(isUpcoming(plan({ status: "self_serve" }), NOW)).toBe(true);
  });

  it("only ever come from booked or no-booking plans, so a query can narrow by status first", () => {
    expect([...UPCOMING_STATUSES].sort()).toEqual(["booked", "self_serve"]);
  });

  it("exclude anything still being organised, paid but not yet booked, closed or completed", () => {
    for (const status of ["voting", "queued", "quoted", "cancelled"]) expect(isUpcoming(plan({ status }), NOW)).toBe(false);
    expect(isUpcoming(plan({ status: "accepted", paid: true }), NOW)).toBe(false);
    expect(isUpcoming(plan({ status: "booked" }), at("2026-12-07T00:00:00Z"))).toBe(false);
  });

  it("treat an unknown end as the default length", () => {
    const p = plan({ status: "booked", selected_window_index: 0, preferred_windows: [{ start: "2026-12-05T11:00:00Z" }] });
    expect(isUpcoming(p, at("2026-12-05T12:59:00Z"))).toBe(true);
    expect(isUpcoming(p, at("2026-12-05T13:00:00Z"))).toBe(false);
  });
});

describe("active plans (the button in each group chat)", () => {
  it("are the ones still being organised, including paid but not yet booked", () => {
    for (const status of ["draft", "voting", "queued", "under_review", "info_needed", "held", "quoted", "accepted"]) {
      expect(isActivePlan(plan({ status }), NOW)).toBe(true);
    }
    expect(isActivePlan(plan({ status: "accepted", paid: true }), NOW)).toBe(true);
  });

  it("exclude upcoming, completed and closed plans", () => {
    for (const status of ["booked", "self_serve", "cancelled", "declined", "expired"]) expect(isActivePlan(plan({ status }), NOW)).toBe(false);
    expect(isActivePlan(plan({ status: "booked" }), at("2026-12-07T00:00:00Z"))).toBe(false);
  });
});

describe("what may happen now (today's rules, shared by the API and the app)", () => {
  it("lets members vote while the plan is proposed, queued or waiting for information", () => {
    expect([...VOTABLE_STATUSES].sort()).toEqual(["draft", "info_needed", "queued", "voting"]);
    expect(canVote("queued")).toBe(true);
    expect(canVote("quoted")).toBe(false);
  });

  it("lets the organiser edit or confirm only while proposed", () => {
    expect(["draft", "voting"].every(canEditPlan)).toBe(true);
    expect(canEditPlan("queued")).toBe(false);
  });

  it("matches the database: members may cancel from these statuses, a booked plan only through the admin", () => {
    expect([...CANCELLABLE_STATUSES].sort()).toEqual(
      ["accepted", "draft", "held", "info_needed", "queued", "quoted", "self_serve", "under_review", "voting"],
    );
    expect(canCancel("booked")).toBe(false);
  });

  it("rebooks only a completed or cancelled plan (DECISIONS 2026-11-27)", () => {
    expect([...REBOOKABLE_STATUSES].sort()).toEqual(["booked", "cancelled", "declined", "expired", "self_serve"]);
    for (const status of ["cancelled", "declined", "expired"]) expect(canRebook(plan({ status }), NOW)).toBe(true);
    for (const status of ["draft", "voting", "queued", "under_review", "info_needed", "held", "quoted", "accepted"]) {
      // Not even once the time has passed: nothing was booked or confirmed to finish.
      expect(canRebook(plan({ status, decided_at: "2026-11-30T00:00:00Z" }), at("2027-01-01T00:00:00Z"))).toBe(false);
    }
  });

  it("rebooks a booked or no-booking plan only once its time has ended", () => {
    for (const status of ["booked", "self_serve"]) {
      expect(canRebook(plan({ status }), NOW)).toBe(false);
      expect(canRebook(plan({ status }), at("2026-12-06T12:59:59Z"))).toBe(false);
      expect(canRebook(plan({ status }), at("2026-12-06T13:00:00Z"))).toBe(true);
    }
    // With no readable time it never counts as finished.
    expect(canRebook(plan({ status: "booked", preferred_windows: [] }), at("2027-01-01T00:00:00Z"))).toBe(false);
  });

  it("keeps the headcount current until a plan is booked, confirmed without booking, or closed", () => {
    for (const status of ["draft", "voting", "queued", "under_review", "info_needed", "held", "quoted", "accepted"]) {
      expect(countsCurrentMembers(status)).toBe(true);
    }
    for (const status of ["booked", "self_serve", "cancelled", "declined", "expired"]) expect(countsCurrentMembers(status)).toBe(false);
  });

  it("counts accepted, booked and no-booking plans as committed for reminders and calendar", () => {
    expect([...CONFIRMED_STATUSES].sort()).toEqual(["accepted", "booked", "self_serve"]);
  });

  it("names who may steward a plan: its organiser, or the group's owner or admin", () => {
    expect(isStewardRole({ isOrganiser: true, role: "member" })).toBe(true);
    expect(isStewardRole({ isOrganiser: false, role: "admin" })).toBe(true);
    expect(isStewardRole({ isOrganiser: false, role: "owner" })).toBe(true);
    expect(isStewardRole({ isOrganiser: false, role: "member" })).toBe(false);
    expect(isStewardRole({ isOrganiser: false, role: null })).toBe(false);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RequestStatusSchema, type PlanCardVote, type RequestStatus } from "@wibez/core";
import { VOTABLE_STATUSES } from "./plan-card";
import {
  ACTION_LABELS, CANCELLABLE_STATUSES, REVEAL_MAX_OLDER_PAGES, attendanceGroups, attendanceSections, hasActions,
  isEnded, nextStep, planActions, planTimeline, popularWindow, revealStep, stepSentence,
  type GroupRole, type RevealInput,
} from "./plan-page";

const ALL: readonly RequestStatus[] = RequestStatusSchema.options;
const ROLES: (GroupRole | null)[] = ["owner", "admin", "member", null];

const viewer = { isOrganiser: false, organiserName: "Priya", canAccept: false };

describe("timeline: every status the API has", () => {
  it("places every status (fails if the API gains one that is not handled)", () => {
    expect(ALL.length).toBe(13);
    for (const status of ALL) {
      for (const needs_booking of [true, false]) {
        const tl = planTimeline({ status, needs_booking });
        if (tl.kind === "steps") {
          expect(tl.steps.filter((s) => s.state === "current")).toHaveLength(1);
          expect(tl.steps[tl.current]!.state).toBe("current");
          expect(tl.steps.slice(0, tl.current).every((s) => s.state === "done")).toBe(true);
          expect(tl.steps.slice(tl.current + 1).every((s) => s.state === "upcoming")).toBe(true);
        } else {
          expect(tl.reason.length).toBeGreaterThan(5);
        }
        expect(nextStep({ status, needs_booking }, viewer).length).toBeGreaterThan(10);
      }
    }
  });

  const labels = (status: RequestStatus, needs_booking = true) => {
    const tl = planTimeline({ status, needs_booking });
    return tl.kind === "steps" ? tl.steps.map((s) => s.label) : [];
  };
  const current = (status: RequestStatus, needs_booking = true) => {
    const tl = planTimeline({ status, needs_booking });
    return tl.kind === "steps" ? tl.steps[tl.current]! : null;
  };

  it("walks plans that need booking through the seven public stages", () => {
    expect(labels("voting")).toEqual([
      "Plan", "Review", "Confirmed", "Quote", "Finalised", "Booked", "Completed",
    ]);
    const at: [RequestStatus, string][] = [
      ["draft", "Plan"], ["voting", "Review"], ["queued", "Review"],
      ["under_review", "Review"], ["info_needed", "Review"], ["held", "Review"],
      ["quoted", "Quote"], ["accepted", "Finalised"], ["booked", "Booked"],
    ];
    for (const [status, label] of at) expect(current(status)!.label, status).toBe(label);
  });

  it("shows confirmed details before Quote and Completed only after the outing ends", () => {
    const confirmed = planTimeline({ status: "queued", needs_booking: true, decided_at: "2026-12-01T00:00:00Z" });
    expect(confirmed.kind === "steps" && confirmed.steps[confirmed.current]?.label).toBe("Confirmed");
    const ended = planTimeline({ status: "booked", needs_booking: true, preferred_windows: [{ start: "2026-12-05T11:00:00Z", end: "2026-12-05T13:00:00Z" }] }, Date.parse("2026-12-05T13:00:00Z"));
    expect(ended.kind === "steps" && ended.steps[ended.current]?.label).toBe("Completed");
  });

  it("carries the qualifier for information needed, on hold and accepted", () => {
    expect(current("info_needed")!.note).toBe("More information needed");
    expect(current("held")!.note).toBe("On hold");
    expect(current("accepted")!.note).toBe("Payment happens here · not booked yet");
    const paid = planTimeline({ status: "accepted", needs_booking: true, paid: true });
    expect(paid.kind === "steps" && paid.steps[paid.current]!.note).toBe("Payment received · not booked yet");
    expect(current("under_review")!.note).toBeNull();
  });

  it("only the booked status reaches the Booked step", () => {
    for (const status of ALL) {
      const step = current(status);
      if (step?.label === "Booked") expect(status).toBe("booked");
    }
    const accepted = planTimeline({ status: "accepted", needs_booking: true });
    if (accepted.kind !== "steps") throw new Error("expected steps");
    expect(accepted.steps[5]!.state).toBe("upcoming");
    expect(nextStep({ status: "accepted", needs_booking: true }, viewer)).toMatch(/not booked yet/i);
  });

  it("gives self-organised plans a short path without quote, payment or booking", () => {
    expect(labels("voting", false)).toEqual(["Plan", "Review", "Confirmed", "Completed"]);
    expect(current("voting", false)!.label).toBe("Review");
    expect(current("self_serve", false)!.label).toBe("Confirmed");
    // self_serve is self-organised whatever the flag says.
    expect(labels("self_serve", true)).toEqual(["Plan", "Review", "Confirmed", "Completed"]);
  });

  it("shows cancelled, expired and declined as one ended state with a reason", () => {
    for (const status of ["cancelled", "expired", "declined"] as const) {
      const tl = planTimeline({ status, needs_booking: true });
      expect(tl.kind).toBe("ended");
      expect(isEnded(status)).toBe(true);
    }
    expect(planTimeline({ status: "cancelled", needs_booking: true })).toMatchObject({ label: "Cancelled", tone: "neutral" });
    expect(planTimeline({ status: "expired", needs_booking: true })).toMatchObject({ label: "Expired" });
    expect(planTimeline({ status: "declined", needs_booking: true, decline_reason: "Fully booked that night" }))
      .toMatchObject({ tone: "bad", reason: "Fully booked that night" });
    expect(planTimeline({ status: "declined", needs_booking: true, decline_reason: "  " }))
      .toMatchObject({ reason: "WIBEZ couldn't book this one." });
    expect(ALL.filter(isEnded).sort()).toEqual(["cancelled", "declined", "expired"]);
  });

  it("describes the current step for a screen reader", () => {
    const tl = planTimeline({ status: "under_review", needs_booking: true });
    if (tl.kind !== "steps") throw new Error("expected steps");
    expect(tl.summary).toBe("Step 2 of 7, current: Review");
    expect(stepSentence(tl.steps, 0)).toBe("Step 1 of 7, done: Plan");
    expect(stepSentence(tl.steps, 3)).toBe("Step 4 of 7, to come: Quote");
    const info = planTimeline({ status: "info_needed", needs_booking: true });
    if (info.kind !== "steps") throw new Error("expected steps");
    expect(info.summary).toBe("Step 2 of 7, current: Review, more information needed");
  });
});

describe("next-step sentence", () => {
  it("says who acts while voting", () => {
    const plan = { status: "voting", needs_booking: true } as const;
    expect(nextStep(plan, { ...viewer, isOrganiser: true })).toMatch(/^Confirm the venue/);
    expect(nextStep(plan, viewer)).toMatch(/^Priya confirms/);
    expect(nextStep(plan, { ...viewer, organiserName: null })).toMatch(/^The organiser confirms/);
    expect(nextStep({ status: "draft", needs_booking: false }, viewer)).toMatch(/reviews the plan/);
  });

  it("tells the organiser to decide on an approved quote, and others who will", () => {
    const plan = { status: "quoted", needs_booking: true } as const;
    expect(nextStep(plan, { ...viewer, canAccept: true })).toMatch(/Your admin-approved quote is ready/);
    expect(nextStep(plan, viewer)).toMatch(/Priya to accept or reject/);
    expect(nextStep(plan, viewer)).toMatch(/Nothing is booked yet/);
  });

  it("never claims a booking before the booked status", () => {
    for (const status of ALL) {
      if (status === "booked") continue;
      const sentence = nextStep({ status, needs_booking: true }, viewer)
        .replace(/nothing is booked yet/gi, "").replace(/not booked yet/gi, "");
      expect(sentence, status).not.toMatch(/\b(is|has been|was) booked\b|confirmed this booking/i);
    }
    expect(nextStep({ status: "booked", needs_booking: true }, viewer)).toMatch(/confirmed this booking/);
  });
});

describe("action matrix", () => {
  const base = { isOrganiser: false, role: "member" as GroupRole | null, archived: false };

  it("offers confirmation to the organiser in Review, including old unconfirmed queued plans", () => {
    for (const status of ALL) {
      for (const isOrganiser of [true, false]) {
        for (const role of ROLES) {
          const a = planActions({ status, isOrganiser, role, archived: false });
          const expected = isOrganiser && ["voting", "queued", "under_review", "info_needed", "held"].includes(status);
          expect(a.primary === "finalise", `${status} org=${isOrganiser} ${role}`).toBe(expected);
        }
      }
    }
  });

  it("enters Review from Plan and does not reconfirm locked details", () => {
    expect(planActions({ ...base, status: "draft", isOrganiser: true }).primary).toBe("review");
    expect(planActions({ ...base, status: "queued", isOrganiser: true, decided_at: "2026-12-01T00:00:00Z" }).primary).toBeNull();
  });

  it("offers Accept quote only to the organiser when quoted", () => {
    for (const status of ALL) {
      for (const isOrganiser of [true, false]) {
        for (const role of ROLES) {
          const a = planActions({ status, isOrganiser, role, archived: false });
          const expected = status === "quoted" && isOrganiser;
          expect(a.primary === "accept_quote", `${status} org=${isOrganiser} ${role}`).toBe(expected);
        }
      }
    }
    expect(planActions({ ...base, status: "quoted" })).toEqual({ primary: null, secondary: [] });
  });

  it("offers Cancel to the organiser, owner or admin in every cancellable status", () => {
    for (const status of ALL) {
      for (const isOrganiser of [true, false]) {
        for (const role of ROLES) {
          const a = planActions({ status, isOrganiser, role, archived: false });
          const steward = isOrganiser || role === "owner" || role === "admin";
          expect(a.secondary.includes("cancel"), `${status} org=${isOrganiser} ${role}`)
            .toBe(steward && CANCELLABLE_STATUSES.has(status));
        }
      }
    }
  });

  it("offers Transfer organiser only to the organiser, on a plan that has not ended", () => {
    for (const status of ALL) {
      for (const isOrganiser of [true, false]) {
        for (const role of ROLES) {
          const a = planActions({ status, isOrganiser, role, archived: false });
          expect(a.secondary.includes("transfer_organiser"), `${status} org=${isOrganiser} ${role}`)
            .toBe(isOrganiser && !isEnded(status));
        }
      }
    }
    expect(planActions({ ...base, status: "voting", isOrganiser: true, hasOtherMembers: false }).secondary)
      .toEqual(["cancel"]);
  });

  it("offers nothing in an archived group", () => {
    for (const status of ALL) {
      for (const isOrganiser of [true, false]) {
        for (const role of ROLES) {
          expect(planActions({ status, isOrganiser, role, archived: true })).toEqual({ primary: null, secondary: [] });
        }
      }
    }
  });

  it("orders the bar: one primary, then transfer, then cancel", () => {
    expect(planActions({ ...base, status: "voting", isOrganiser: true, role: "owner" }))
      .toEqual({ primary: "finalise", secondary: ["transfer_organiser", "cancel"] });
    expect(planActions({ ...base, status: "quoted", isOrganiser: false, role: "admin" }))
      .toEqual({ primary: null, secondary: ["cancel"] });
  });

  it("shows no bar for a plain member or an ended plan", () => {
    expect(hasActions(planActions({ ...base, status: "voting" }))).toBe(false);
    for (const status of ["cancelled", "expired", "declined"] as const) {
      expect(hasActions(planActions({ status, isOrganiser: true, role: "owner", archived: false })), status).toBe(false);
    }
    expect(hasActions(planActions({ ...base, status: "voting", isOrganiser: true }))).toBe(true);
  });

  it("does not offer to cancel a booked plan: only a WIBEZ admin can", () => {
    expect(planActions({ status: "booked", isOrganiser: true, role: "owner", archived: false }))
      .toEqual({ primary: null, secondary: ["transfer_organiser"] });
    expect(planActions({ status: "booked", isOrganiser: false, role: "owner", archived: false }))
      .toEqual({ primary: null, secondary: [] });
  });

  it("has a label for every action", () => {
    expect(Object.keys(ACTION_LABELS).sort()).toEqual(["accept_quote", "cancel", "finalise", "review", "transfer_organiser"]);
  });

  it("allows cancelling from exactly the statuses the database allows a member to cancel from", () => {
    const sql = readFileSync(resolve(process.cwd(), "../../packages/db/migrations/0001_queue_guard.sql"), "utf8");
    const fromDb = [...sql.matchAll(/\('(\w+)',\s*'cancelled',\s*'member'/g)].map((m) => m[1]!).sort();
    expect(fromDb.length).toBeGreaterThan(5);
    expect([...CANCELLABLE_STATUSES].sort()).toEqual(fromDb);
  });

  it("keeps the votable statuses in step with the answer controls", () => {
    for (const status of ALL) expect(VOTABLE_STATUSES.has(status)).toBe(["draft", "voting", "queued", "info_needed"].includes(status));
  });
});

const vote = (id: string, v: PlanCardVote["vote"], current_member = true): PlanCardVote => ({
  user_id: id, display_name: `Person ${id}`, avatar_url: null, vote: v, window_prefs: [],
  voted_at: "2026-11-01T00:00:00.000Z", current_member,
});
const member = (id: string) => ({ user_id: id, display_name: `Person ${id}`, avatar_url: null });

describe("who's in", () => {
  const members = ["a", "b", "c", "d", "e"].map(member);

  it("groups current members by answer and lists silence as not answered", () => {
    const g = attendanceGroups([vote("a", "in"), vote("b", "maybe"), vote("c", "out")], members);
    expect(g.in.map((p) => p.id)).toEqual(["a"]);
    expect(g.maybe.map((p) => p.id)).toEqual(["b"]);
    expect(g.out.map((p) => p.id)).toEqual(["c"]);
    expect(g.none.map((p) => p.id)).toEqual(["d", "e"]);
  });

  it("leaves out members who left, even with a vote on the plan", () => {
    const g = attendanceGroups([vote("a", "in"), vote("gone", "in", false)], members);
    expect(g.in.map((p) => p.id)).toEqual(["a"]);
    expect([...g.in, ...g.maybe, ...g.out, ...g.none].some((p) => p.id === "gone")).toBe(false);
    expect(g.none).toHaveLength(4);
  });

  it("never shows silence as a vote", () => {
    const g = attendanceGroups([], members);
    expect(g.in).toHaveLength(0);
    expect(g.maybe).toHaveLength(0);
    expect(g.out).toHaveLength(0);
    expect(g.none).toHaveLength(5);
  });

  it("without the member list shows only current voters and lists nobody as unanswered", () => {
    const g = attendanceGroups([vote("a", "in"), vote("gone", "out", false)], null);
    expect(g.in.map((p) => p.id)).toEqual(["a"]);
    expect(g.out).toHaveLength(0);
    expect(g.none).toHaveLength(0);
  });

  it("builds headed sections with counts, leaving empty ones out", () => {
    const g = attendanceGroups([vote("a", "in"), vote("b", "in"), vote("c", "out")], members);
    const open = attendanceSections(g, { open: true });
    expect(open.map((s) => s.title)).toEqual(["In", "Can't", "Not answered yet"]);
    expect(open.map((s) => s.label)).toEqual(["In, 2 people", "Can't, 1 person", "Not answered yet, 2 people"]);
    expect(attendanceSections(g, { open: false }).at(-1)!.title).toBe("Didn't answer");
    expect(attendanceSections(attendanceGroups([], []), { open: true })).toEqual([]);
  });
});

describe("popular time", () => {
  it("picks the most chosen time, the earliest on a tie, and 0 when empty", () => {
    expect(popularWindow([1, 4, 2])).toBe(1);
    expect(popularWindow([2, 2, 1])).toBe(0);
    expect(popularWindow([0, 0, 0])).toBe(0);
    expect(popularWindow([])).toBe(0);
  });
});

describe("revealing a plan's card from a link", () => {
  const ready: RevealInput = {
    ready: true, cardShown: false, planKnown: true, awaitingNewPlan: false,
    reachedStart: false, olderPagesLoaded: 0, loadingOlder: false,
  };

  it("waits for messages, the member and the cards before doing anything", () => {
    expect(revealStep({ ...ready, ready: false })).toBe("wait");
    expect(revealStep({ ...ready, ready: false, cardShown: true })).toBe("wait");
    expect(revealStep({ ...ready, ready: false, planKnown: false })).toBe("wait");
  });

  it("scrolls once the card is shown", () => {
    expect(revealStep({ ...ready, cardShown: true })).toBe("scroll");
    expect(revealStep({ ...ready, cardShown: true, loadingOlder: true })).toBe("scroll");
  });

  it("loads older history for a card older than the loaded page, one page at a time", () => {
    expect(revealStep(ready)).toBe("older");
    expect(revealStep({ ...ready, loadingOlder: true })).toBe("wait");
  });

  it("opens the plan page when the card cannot be found", () => {
    expect(revealStep({ ...ready, reachedStart: true })).toBe("open_plan");
    expect(revealStep({ ...ready, olderPagesLoaded: REVEAL_MAX_OLDER_PAGES })).toBe("open_plan");
    expect(revealStep({ ...ready, planKnown: false })).toBe("open_plan");
  });

  it("keeps waiting for a plan that was only just made", () => {
    expect(revealStep({ ...ready, planKnown: false, awaitingNewPlan: true })).toBe("wait");
  });
});

describe("an accepted quote says where payment stands", () => {
  const accepted = { status: "accepted" as const, needs_booking: true };
  const now = Date.parse("2026-12-01T00:00:00Z");

  it("unpaid: anyone in the group can pay, and WIBEZ confirms before booking", () => {
    expect(nextStep({ ...accepted, paid: false, pay_by: "2026-12-02T00:00:00Z" }, viewer, now))
      .toBe("Quote accepted. Anyone in the group can pay with PayNow below; WIBEZ confirms it before booking. Not booked yet.");
  });

  it("claimed: does not invite a second transfer while WIBEZ checks", () => {
    const payment_summary = { due_cents: 8800, captured_cents: 0, claimed_cents: 8800 };
    expect(nextStep({ ...accepted, paid: false, payment_summary, pay_by: "2026-11-30T00:00:00Z" }, viewer, now))
      .toBe("A transfer is recorded as sent. WIBEZ checks the account before booking. Not booked yet.");
  });

  it("paid: WIBEZ books next, and it is still not booked", () => {
    expect(nextStep({ ...accepted, paid: true, pay_by: "2026-11-30T00:00:00Z" }, viewer, now))
      .toBe("Payment received. WIBEZ books next. Not booked yet.");
  });

  it("past the deadline: stops asking for money", () => {
    const sentence = nextStep({ ...accepted, paid: false, pay_by: "2026-11-30T00:00:00Z" }, viewer, now);
    expect(sentence).toBe("The payment deadline has passed, so don't send money for this quote. Not booked yet.");
  });
});

describe("money agreed after the quote", () => {
  const viewer = { isOrganiser: true, organiserName: null, canAccept: true };
  it("says an extra cost is still to pay on a booked plan", () => {
    const plan = { status: "booked" as const, needs_booking: true, paid: false, payment_summary: { due_cents: 9800, captured_cents: 8800, claimed_cents: 0 } };
    expect(nextStep(plan, viewer)).toBe("WIBEZ has confirmed this booking. An extra cost you agreed to is still to be paid below.");
  });
});

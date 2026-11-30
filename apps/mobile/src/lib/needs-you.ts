import type { GroupSummary, PlanNeedingVote, PlansNeedingVote, Vote } from "@wibez/core";
import { sgCompactRange, sgParts } from "./format";

/**
 * Pure logic behind home's "Needs you" strip: which time to show on a row, what
 * the row says, how an answer moves through it, and the create menu's choice of
 * group. Nothing here touches the network or React, so all of it is unit-tested.
 */

/** Rows shown before the "N more" row. */
export const VISIBLE_ROWS = 3;
/** How long the confirmation line stays before the row collapses. */
export const CONFIRM_MS = 4000;
/** The collapse itself. Under Reduce Motion the row simply goes. */
export const COLLAPSE_MS = 180;

/** A row's quiet link: it opens the chat at the plan's card, where times are picked. */
export const PICK_TIMES_LABEL = "Pick times";
export const STALE_ROW_NOTICE = "This plan changed. Open it to answer.";

/* ── the time a row shows ───────────────────────────────────────────────── */

type Window = PlanNeedingVote["preferred_windows"][number];

export type RowTime =
  | { kind: "upcoming"; label: string; weekday: string; index: number }
  | { kind: "past"; label: string }
  | { kind: "none"; label: string };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/**
 * The soonest time option that has not finished, in Singapore time. A window
 * still under way counts as upcoming. When every option is over the row says
 * so rather than showing a date that has gone; with no options at all it says
 * that. Ties on start keep the earlier-listed option.
 */
export function rowTime(windows: readonly Window[], now: number): RowTime {
  let best = -1;
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i]!;
    if (Date.parse(w.end) <= now) continue;
    if (best === -1 || Date.parse(w.start) < Date.parse(windows[best]!.start)) best = i;
  }
  if (best !== -1) {
    const w = windows[best]!;
    return {
      kind: "upcoming", index: best, label: sgCompactRange(w.start, w.end),
      weekday: WEEKDAYS[sgParts(w.start).weekday]!,
    };
  }
  // The API no longer lists a plan whose times have all ended; this stays as a
  // fallback for a row that went stale while the screen was open.
  if (windows.length > 0) return { kind: "past", label: "Times have passed" };
  return { kind: "none", label: "No times yet" };
}

/* ── a row ──────────────────────────────────────────────────────────────── */

/** Short words for the buttons; the accessible name carries the plan. */
export const ANSWERS: readonly { vote: Vote; label: string }[] = [
  { vote: "in", label: "In" },
  { vote: "maybe", label: "Maybe" },
  { vote: "out", label: "Can't" },
];

/** "In for Badminton on Saturday": what a screen reader hears on each button. */
export function answerLabel(vote: Vote, title: string, time: RowTime): string {
  const on = time.kind === "upcoming" ? ` on ${time.weekday}` : "";
  return vote === "in" ? `In for ${title}${on}`
    : vote === "maybe" ? `Maybe for ${title}${on}`
    : `Can't make it to ${title}${on}`;
}

/** "2 in · 1 maybe": who has answered so far, silence left out. */
export function answeredText(p: Pick<PlanNeedingVote, "in_count" | "maybe_count" | "out_count">): string {
  const parts = [
    p.in_count ? `${p.in_count} in` : null,
    p.maybe_count ? `${p.maybe_count} maybe` : null,
    p.out_count ? `${p.out_count} can't` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No answers yet";
}

export type RowView = {
  planId: string;
  groupId: string;
  title: string;
  groupName: string;
  time: RowTime;
  answered: string;
  /** Spoken name of the row body, which opens the chat. */
  openLabel: string;
};

export function rowView(plan: PlanNeedingVote, now: number): RowView {
  const time = rowTime(plan.preferred_windows, now);
  const answered = answeredText(plan);
  return {
    planId: plan.id, groupId: plan.group_id, title: plan.title, groupName: plan.group_name,
    time, answered,
    openLabel: `Open ${plan.title} in ${plan.group_name}. ${time.label}. ${answered}.`,
  };
}

/** What the row says after an answer. Never claims more than was sent. */
export function confirmation(vote: Vote, title: string): string {
  return vote === "in" ? `You're in for ${title}`
    : vote === "maybe" ? "Marked maybe"
    : "Marked can't make it";
}

/* ── the strip's state ──────────────────────────────────────────────────── */

export type RowPhase =
  | { kind: "idle" }
  | { kind: "sending"; vote: Vote }
  /** Confirmed by the server; the confirmation line shows. */
  | { kind: "done"; vote: Vote }
  | { kind: "collapsing"; vote: Vote };

export type RowEntry = {
  plan: PlanNeedingVote;
  phase: RowPhase;
  /** An inline line on the row: a failed answer, or a plan that changed. */
  notice: string | null;
  /** The plan changed under the member; answering here stays off until they open it. */
  stale: boolean;
};

export type NeedsYouState = {
  /** Oldest first, as the server returned them. */
  order: string[];
  rows: Record<string, RowEntry>;
  /** Waiting plans the server has but did not return (it caps at ten). */
  beyond: number;
  /** Answered here and gone from the strip; a late, older response cannot bring them back. */
  removed: string[];
  loaded: boolean;
};

export const initialNeedsYou: NeedsYouState = { order: [], rows: {}, beyond: 0, removed: [], loaded: false };

export type NeedsYouAction =
  | { type: "loaded"; data: PlansNeedingVote }
  | { type: "submit"; planId: string; vote: Vote }
  | { type: "succeeded"; planId: string }
  | { type: "failed"; planId: string; notice: string }
  /** The API refused the version: `plan` is the fresh row, or null if it could not be fetched. */
  | { type: "stale"; planId: string; plan: PlanNeedingVote | null }
  | { type: "collapse"; planId: string }
  | { type: "remove"; planId: string }
  /** A different signed-in member: nothing from before may show. */
  | { type: "reset" };

const settling = (e: RowEntry) => e.phase.kind !== "idle";

export function needsYouReducer(state: NeedsYouState, action: NeedsYouAction): NeedsYouState {
  const patch = (planId: string, f: (e: RowEntry) => RowEntry): NeedsYouState => {
    const e = state.rows[planId];
    return e ? { ...state, rows: { ...state.rows, [planId]: f(e) } } : state;
  };
  switch (action.type) {
    case "loaded": {
      const rows: Record<string, RowEntry> = {};
      const order: string[] = [];
      for (const plan of action.data.plans) {
        if (state.removed.includes(plan.id)) continue;
        const prior = state.rows[plan.id];
        // A row mid-answer or showing its confirmation keeps its own copy: the
        // list is read before or after this member's write, and either is fine.
        rows[plan.id] = prior ? (settling(prior) ? prior : { ...prior, plan }) : { plan, phase: { kind: "idle" }, notice: null, stale: false };
        order.push(plan.id);
      }
      // The server no longer lists a plan this member just answered; the strip
      // must not yank its confirmation out from under their thumb.
      state.order.forEach((id, at) => {
        const e = state.rows[id]!;
        if (rows[id] || !settling(e)) return;
        rows[id] = e;
        order.splice(Math.min(at, order.length), 0, id);
      });
      return {
        ...state, rows, order, loaded: true,
        beyond: Math.max(0, action.data.total - action.data.plans.length),
      };
    }
    case "submit": {
      const e = state.rows[action.planId];
      if (!e || e.phase.kind !== "idle" || e.stale) return state;
      return patch(action.planId, (r) => ({ ...r, phase: { kind: "sending", vote: action.vote }, notice: null }));
    }
    case "succeeded":
      return patch(action.planId, (r) =>
        r.phase.kind === "sending" ? { ...r, phase: { kind: "done", vote: r.phase.vote }, notice: null } : r);
    case "failed":
      // Rollback is dropping the sending phase: the row's own data was never touched.
      return patch(action.planId, (r) =>
        r.phase.kind === "sending" ? { ...r, phase: { kind: "idle" }, notice: action.notice } : r);
    case "stale":
      return patch(action.planId, (r) => ({
        ...r, phase: { kind: "idle" }, notice: STALE_ROW_NOTICE, stale: true, plan: action.plan ?? r.plan,
      }));
    case "collapse":
      return patch(action.planId, (r) =>
        r.phase.kind === "done" ? { ...r, phase: { kind: "collapsing", vote: r.phase.vote } } : r);
    case "remove": {
      if (!state.rows[action.planId]) return state;
      const { [action.planId]: _gone, ...rows } = state.rows;
      return {
        ...state, rows, order: state.order.filter((id) => id !== action.planId),
        removed: [...state.removed, action.planId],
      };
    }
    case "reset":
      return initialNeedsYou;
  }
}

/** Plans still waiting for this member, counting the ones the server did not return. */
export function pendingCount(state: NeedsYouState): number {
  const here = state.order.filter((id) => {
    const k = state.rows[id]?.phase.kind;
    return k === "idle" || k === "sending" || k === "done";
  }).length;
  return here + state.beyond;
}

/* ── how many rows show, and the "N more" row ───────────────────────────── */

export type MoreRow =
  /** Taps to show every row the server returned. */
  | { kind: "expand"; label: string }
  /** Quiet and inert: waiting plans beyond the ten returned. */
  | { kind: "beyond"; label: string }
  | null;

export function visibleIds(order: readonly string[], expanded: boolean): string[] {
  return expanded ? order.slice() : order.slice(0, VISIBLE_ROWS);
}

export function moreRow(rowCount: number, beyond: number, expanded: boolean): MoreRow {
  if (!expanded) {
    const hidden = Math.max(0, rowCount - VISIBLE_ROWS) + beyond;
    return hidden > 0 ? { kind: "expand", label: `${hidden} more` } : null;
  }
  return beyond > 0 ? { kind: "beyond", label: `${beyond} more in your chats` } : null;
}

/* ── the create menu ────────────────────────────────────────────────────── */

export type CreateChoice =
  | { kind: "none" }
  | { kind: "single"; group: GroupSummary }
  | { kind: "pick"; groups: GroupSummary[] };

/** A group a plan can be started in: the list only holds groups the member is in, minus archived ones. */
export const eligibleForPlan = (g: Pick<GroupSummary, "archived_at">) => !g.archived_at;

/** None: say a group comes first. One: go straight to its composer. Several: ask which. */
export function createChoice(groups: readonly GroupSummary[]): CreateChoice {
  const eligible = groups.filter(eligibleForPlan);
  if (eligible.length === 0) return { kind: "none" };
  if (eligible.length === 1) return { kind: "single", group: eligible[0]! };
  return { kind: "pick", groups: eligible };
}

export const memberCountLabel = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;

/** How many waiting plans show under one chat in the list before "N more in this chat". */
export const IN_CHAT_ROWS = 2;

/** The plans waiting for this member's answer in one group, as shown under that chat in the list. */
export function waitingInGroup(state: NeedsYouState, groupId: string): { shown: string[]; more: number } {
  const ids = state.order.filter((id) => state.rows[id]?.plan.group_id === groupId);
  return { shown: ids.slice(0, IN_CHAT_ROWS), more: Math.max(0, ids.length - IN_CHAT_ROWS) };
}

/** The collapsed line under a chat that opens its waiting plans. */
export const waitingLabel = (count: number) => `${count} ${count === 1 ? "plan" : "plans"} waiting for you`;

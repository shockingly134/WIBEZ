import type { GroupPlanCards, PlanCard, PlanCardVote, RequestStatus, Vote } from "@wibez/core";
import { REQUEST_STATUS_COPY, sgCompactRange, sgTime } from "./format";

/**
 * Pure logic behind the chat's plan cards: who said what, what the card should
 * show while a vote is in flight, and where each card sits among the messages.
 * Nothing here touches the network or React, so all of it is unit-tested.
 */

/**
 * Statuses where a member's vote is accepted. Mirrors `VOTABLE` in
 * apps/api/src/routes/requests.ts — the API is the authority and refuses a vote
 * outside these with `voting_closed`; this copy only decides whether the chips
 * are offered. Keep the two in step.
 */
export const VOTABLE_STATUSES: ReadonlySet<string> = new Set(["draft", "voting", "queued", "info_needed"]);

/** While the group is still choosing, a member's preferred times can change. */
const CHOOSING_STATUSES: ReadonlySet<string> = new Set(["draft", "voting"]);

/** Statuses where one time option has been settled on and should show as chosen. */
const SETTLED_STATUSES: ReadonlySet<string> = new Set([
  "queued", "under_review", "info_needed", "quoted", "accepted", "booked", "self_serve", "held",
]);

export const isVotable = (status: string) => VOTABLE_STATUSES.has(status);
export const canChangeTimes = (status: string) => CHOOSING_STATUSES.has(status);

/** Index of the settled time, or null while the group is still choosing (or the plan ended). */
export function settledWindow(plan: Pick<PlanCard, "status" | "selected_window_index" | "preferred_windows">): number | null {
  if (!SETTLED_STATUSES.has(plan.status)) return null;
  const index = plan.selected_window_index ?? 0;
  return index < plan.preferred_windows.length ? index : null;
}

/**
 * A time option in Singapore time on one line: "Sat 6 Dec, 7pm–9pm", with
 * both dates only when the option runs past midnight.
 */
export const windowLabel = (w: { start: string; end: string }): string => sgCompactRange(w.start, w.end);

/* ── long lists of times ────────────────────────────────────────────────── */

/** A plan can offer up to five times; the card shows this many until asked for the rest. */
export const VISIBLE_TIMES = 3;

export const hiddenTimeCount = (total: number) => Math.max(0, total - VISIBLE_TIMES);
export const isTimeShown = (index: number, expanded: boolean) => expanded || index < VISIBLE_TIMES;

/** "2 more times", "1 more time". */
export const moreTimesLabel = (hidden: number) => `${hidden} more ${hidden === 1 ? "time" : "times"}`;
export const FEWER_TIMES_LABEL = "Show fewer times";

/**
 * Whether a card opens with every time showing: when something the member
 * should see sits among the hidden ones, which is a time they picked or the
 * time that was settled on.
 */
export function startsExpanded(total: number, ownPrefs: readonly number[], settled: number | null): boolean {
  if (hiddenTimeCount(total) === 0) return false;
  const hidden = (i: number) => i >= VISIBLE_TIMES && i < total;
  return ownPrefs.some(hidden) || (settled !== null && hidden(settled));
}

/**
 * Cards that have been opened out, by plan id. The list scrolls cards off and
 * on screen, which would otherwise close them; a card is forgotten when its
 * screen is left.
 */
const openedTimes = new Set<string>();
export const timesOpened = (planId: string) => openedTimes.has(planId);
export function rememberTimes(planId: string, open: boolean) {
  if (open) openedTimes.add(planId); else openedTimes.delete(planId);
}
export const forgetOpenedTimes = () => openedTimes.clear();

/** The status pill. Reuses the app's member-facing copy; unknown statuses show as-is. */
export const statusCopy = (status: string) => REQUEST_STATUS_COPY[status] ?? status;

export type StatusTone = "neutral" | "good" | "warn" | "bad";

/** Coral is reserved for primary actions, so a status never uses the brand tone. */
export function statusTone(status: RequestStatus | string): StatusTone {
  if (status === "booked") return "good";
  if (status === "quoted" || status === "info_needed" || status === "held") return "warn";
  if (status === "declined") return "bad";
  return "neutral";
}

/** Why the vote chips are off, in plain words. Null when voting is open. */
export function votingClosedReason(status: string): string | null {
  if (isVotable(status)) return null;
  switch (status) {
    case "under_review": return "Voting has closed while someone looks at this plan.";
    case "quoted":       return "Voting has closed while the organiser decides on the price.";
    case "accepted":     return "Voting has closed while the booking is made. It isn't booked yet.";
    case "booked":       return "Voting has closed. This plan is booked.";
    case "declined":     return "Voting has closed. This one couldn't be booked.";
    case "expired":      return "Voting has closed. This plan expired.";
    case "cancelled":    return "Voting has closed. This plan was cancelled.";
    case "self_serve":   return "Voting has closed. The group is sorting this one out itself.";
    case "held":         return "Voting is paused while this plan is on hold.";
    default:             return "Voting is closed on this plan.";
  }
}

/* ── closed cards ───────────────────────────────────────────────────────── */

/**
 * Whole dollars drop the cents ("S$14"); anything else keeps them ("S$12.50").
 * Display only: the amount stays integer cents everywhere else.
 */
export function planMoney(cents: number): string {
  const whole = Math.trunc(cents);
  const abs = Math.abs(whole);
  const dollars = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = abs % 100;
  return `${whole < 0 ? "-" : ""}S$${dollars}${rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`}`;
}

/**
 * The one quiet line on a closed plan's card: what this member said, then the
 * group's count, then the chosen time if there is one. A time is never
 * described as booked here; the status pill carries that.
 */
export function closedSummary(
  plan: Pick<PlanCard, "status" | "selected_window_index" | "preferred_windows">,
  choice: MemberChoice,
  tally: Tally,
): string {
  const mine = choice.vote === "in" ? "You were in"
    : choice.vote === "maybe" ? "You said maybe"
    : choice.vote === "out" ? "You couldn't make it"
    : "You didn't vote";
  const parts = [mine, tallyText({ ...tally, toVote: 0 })];
  const at = settledWindow(plan);
  if (at !== null) {
    parts.push(sgTime(plan.preferred_windows[at]!.start, { weekday: "short" }).replace(/[  ]/g, " "));
  }
  return parts.join(" · ");
}

/** One readable sentence for a compact card: title, status, then the summary. */
export function closedCardLabel(title: string, status: string, summary: string): string {
  return `${title}. ${statusCopy(status)}. ${summary.split(" · ").join(", ")}.`;
}

/* ── one member's choice ────────────────────────────────────────────────── */

/** A member's answer: a vote (or none yet) and their times, first choice first. */
export type MemberChoice = { vote: Vote | null; prefs: number[] };

export const NO_CHOICE: MemberChoice = { vote: null, prefs: [] };

export function choiceOf(votes: readonly PlanCardVote[], userId: string): MemberChoice {
  const mine = votes.find((v) => v.user_id === userId);
  return mine ? { vote: mine.vote, prefs: [...mine.window_prefs] } : NO_CHOICE;
}

/**
 * Tapping a time adds it after the ones already picked, or removes it. The
 * order of taps is the preference order — the shape `window_prefs` stores.
 */
export function togglePref(prefs: readonly number[], index: number): number[] {
  return prefs.includes(index) ? prefs.filter((i) => i !== index) : [...prefs, index];
}

export type Me = { id: string; display_name: string; avatar_url: string | null };

/** The votes as they would be with `choice` applied for `me`. No vote means no row. */
export function withChoice(votes: readonly PlanCardVote[], me: Me, choice: MemberChoice): PlanCardVote[] {
  const others = votes.filter((v) => v.user_id !== me.id);
  if (!choice.vote) return others;
  const existing = votes.find((v) => v.user_id === me.id);
  return [...others, {
    user_id: me.id, display_name: me.display_name, avatar_url: me.avatar_url,
    vote: choice.vote, window_prefs: [...choice.prefs],
    voted_at: existing?.voted_at ?? new Date(0).toISOString(),
    current_member: true,
  }];
}

/* ── tallies ────────────────────────────────────────────────────────────── */

export type Tally = {
  in: number; maybe: number; out: number;
  /** Current members who have not answered. Silence is never a vote. */
  toVote: number;
  inPeople: { id: string; display_name: string; avatar_url: string | null }[];
};

/**
 * Counts the group as it is now: a vote from someone who left is not counted.
 * Once voting has closed nobody is "still to vote", so `open: false` drops it.
 */
export function computeTally(votes: readonly PlanCardVote[], memberCount: number, { open = true } = {}): Tally {
  const current = votes.filter((v) => v.current_member);
  const count = (vote: Vote) => current.filter((v) => v.vote === vote).length;
  return {
    in: count("in"), maybe: count("maybe"), out: count("out"),
    toVote: open ? Math.max(0, memberCount - current.length) : 0,
    inPeople: current.filter((v) => v.vote === "in")
      .map((v) => ({ id: v.user_id, display_name: v.display_name, avatar_url: v.avatar_url })),
  };
}

/** "3 in · 1 maybe · 1 to vote" — zero maybes, can'ts and waits are left out. */
export function tallyText(t: Tally): string {
  return [
    `${t.in} in`,
    t.maybe ? `${t.maybe} maybe` : null,
    t.out ? `${t.out} can't` : null,
    t.toVote ? `${t.toVote} to vote` : null,
  ].filter(Boolean).join(" · ");
}

/** The same tally as one sentence for screen readers. */
export function tallySentence(t: Tally): string {
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const parts = [`${people(t.in)} in`];
  if (t.maybe) parts.push(`${t.maybe} maybe`);
  if (t.out) parts.push(`${t.out} can't make it`);
  if (t.toVote) parts.push(`${t.toVote} still to vote`);
  const last = parts.pop()!;
  return `${parts.length ? `${parts.join(", ")} and ${last}` : last}.`;
}

/**
 * How many current members picked each time. Like the API's own window
 * tallies, someone who said they can't come is not counted towards a time.
 */
export function optionCounts(votes: readonly PlanCardVote[], windowCount: number): number[] {
  const counts = Array.from({ length: windowCount }, () => 0);
  for (const v of votes) {
    if (!v.current_member || v.vote === "out") continue;
    for (const i of new Set(v.window_prefs)) if (i >= 0 && i < windowCount) counts[i]! += 1;
  }
  return counts;
}

/* ── optimistic state ───────────────────────────────────────────────────── */

export const STALE_PLAN_NOTICE = "This plan changed. Check it and vote again.";

export type CardEntry = {
  /** The plan as the server last described it. */
  server: PlanCard;
  /** The choice on its way to the server. At most one per card. */
  pending: MemberChoice | null;
  /** Times picked before voting: kept on this device until a vote sends them. */
  draftPrefs: number[] | null;
  /** An inline message on the card, such as a failed vote. */
  notice: string | null;
  /** `writeSeq` at this card's last confirmed write by this member. */
  localSeq: number;
};

export type CardsState = {
  me: Me;
  memberCount: number;
  /** Plan ids, oldest first. */
  order: string[];
  plans: Record<string, CardEntry>;
  /** Bumped by every confirmed write, so an older refresh can be recognised. */
  writeSeq: number;
  loaded: boolean;
};

export type CardsAction =
  /** `token` is `writeSeq` when the refresh request was sent. */
  | { type: "refreshed"; data: GroupPlanCards; token: number }
  | { type: "submit"; planId: string; choice: MemberChoice }
  | { type: "succeeded"; planId: string }
  | { type: "failed"; planId: string; notice: string }
  | { type: "stale"; planId: string; plan: PlanCard | null }
  | { type: "draftPrefs"; planId: string; prefs: number[] }
  | { type: "dismiss"; planId: string }
  /** A different group or signed-in member: nothing from before may show. */
  | { type: "reset"; me: Me };

export const initialCardsState = (me: Me): CardsState =>
  ({ me, memberCount: 0, order: [], plans: {}, writeSeq: 0, loaded: false });

function update(state: CardsState, planId: string, patch: (e: CardEntry) => CardEntry): CardsState {
  const entry = state.plans[planId];
  return entry ? { ...state, plans: { ...state.plans, [planId]: patch(entry) } } : state;
}

export function cardsReducer(state: CardsState, action: CardsAction): CardsState {
  switch (action.type) {
    case "refreshed": {
      const plans: Record<string, CardEntry> = {};
      for (const incoming of action.data.plans) {
        const prior = state.plans[incoming.id];
        let server = incoming;
        // A refresh sent before this member's own confirmed write can still
        // carry their old vote; keep the confirmed one, take everyone else's.
        if (prior && prior.localSeq > action.token) {
          server = { ...incoming, votes: withChoice(incoming.votes, state.me, choiceOf(prior.server.votes, state.me.id)) };
        }
        plans[incoming.id] = prior
          ? { ...prior, server }
          : { server, pending: null, draftPrefs: null, notice: null, localSeq: 0 };
      }
      return { ...state, memberCount: action.data.member_count, order: action.data.plans.map((p) => p.id), plans, loaded: true };
    }
    case "submit": {
      const entry = state.plans[action.planId];
      if (!entry || entry.pending || !action.choice.vote) return state;
      return update(state, action.planId, (e) => ({ ...e, pending: action.choice, notice: null }));
    }
    case "succeeded": {
      const entry = state.plans[action.planId];
      if (!entry?.pending) return state;
      const writeSeq = state.writeSeq + 1;
      return {
        ...update(state, action.planId, (e) => ({
          ...e, pending: null, draftPrefs: null, notice: null, localSeq: writeSeq,
          server: { ...e.server, votes: withChoice(e.server.votes, state.me, e.pending!) },
        })),
        writeSeq,
      };
    }
    case "failed":
      // Rollback is dropping the pending choice: the server copy was never touched.
      return update(state, action.planId, (e) => ({ ...e, pending: null, notice: action.notice }));
    case "stale":
      return update(state, action.planId, (e) => ({
        ...e, pending: null, draftPrefs: null, notice: STALE_PLAN_NOTICE, server: action.plan ?? e.server,
      }));
    case "draftPrefs":
      return update(state, action.planId, (e) => ({ ...e, draftPrefs: action.prefs, notice: null }));
    case "dismiss":
      return update(state, action.planId, (e) => ({ ...e, notice: null }));
    case "reset":
      return initialCardsState(action.me);
  }
}

/** What the card shows for this member: the pending choice first, then the server's. */
export function displayChoice(entry: CardEntry, me: Me): MemberChoice {
  if (entry.pending) return entry.pending;
  const saved = choiceOf(entry.server.votes, me.id);
  if (!saved.vote && entry.draftPrefs) return { vote: null, prefs: entry.draftPrefs };
  return saved;
}

/** The votes the card counts, with this member's pending choice already applied. */
export function displayVotes(entry: CardEntry, me: Me): PlanCardVote[] {
  return entry.pending ? withChoice(entry.server.votes, me, entry.pending) : entry.server.votes;
}

/**
 * The request a tap should make, or null when it should do nothing.
 * Tapping the selected vote again, or tapping while a vote is in flight, is a no-op.
 */
export function voteIntent(entry: CardEntry, me: Me, vote: Vote): MemberChoice | null {
  if (entry.pending || !isVotable(entry.server.status)) return null;
  const current = displayChoice(entry, me);
  if (current.vote === vote) return null;
  return { vote, prefs: current.prefs };
}

/**
 * A time tap. With a vote already saved it sends that vote with the new times;
 * without one it only changes the local draft, because the API stores times
 * only as part of a vote and a tap on a time is not an answer to the plan.
 */
export function prefsIntent(entry: CardEntry, me: Me, index: number):
  | { kind: "send"; choice: MemberChoice } | { kind: "draft"; prefs: number[] } | null {
  if (entry.pending || !isVotable(entry.server.status) || !canChangeTimes(entry.server.status)) return null;
  if (index < 0 || index >= entry.server.preferred_windows.length) return null;
  const current = displayChoice(entry, me);
  const prefs = togglePref(current.prefs, index);
  return current.vote ? { kind: "send", choice: { vote: current.vote, prefs } } : { kind: "draft", prefs };
}

/* ── placement in the message stream ────────────────────────────────────── */

type MessageRowLike = {
  message: { id: string; created_at: string };
  dayBreak: boolean; firstOfBurst: boolean; lastOfBurst: boolean;
};

export type StreamItem<R extends MessageRowLike> =
  | { type: "message"; key: string; row: R }
  | { type: "plan"; key: string; planId: string; created_at: string; dayBreak: boolean };

const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * Places each plan's card among the messages at the moment it was created.
 *
 * A plan older than the oldest loaded message waits until that history is
 * loaded (`complete` says the whole history is here), so it never appears at
 * the top of a page it does not belong to. Ties go message-first, then by
 * plan creation time and id, so the order is stable across polls. Day breaks
 * and bursts are recomputed around the cards: a card starts a day if it is the
 * first thing that day, and the bubbles either side of it end and start bursts.
 */
export function mergePlanCards<R extends MessageRowLike>(
  rows: readonly R[],
  plans: readonly { id: string; created_at: string }[],
  { complete }: { complete: boolean },
): StreamItem<R>[] {
  const oldest = rows[0]?.message.created_at;
  const visible = plans
    .filter((p) => complete || !oldest || Date.parse(p.created_at) >= Date.parse(oldest))
    .slice()
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const out: StreamItem<R>[] = [];
  let p = 0;
  const pushPlan = () => {
    const plan = visible[p++]!;
    out.push({ type: "plan", key: `plan-${plan.id}`, planId: plan.id, created_at: plan.created_at, dayBreak: false });
  };
  for (const row of rows) {
    while (p < visible.length && Date.parse(visible[p]!.created_at) < Date.parse(row.message.created_at)) pushPlan();
    out.push({ type: "message", key: row.message.id, row });
  }
  while (p < visible.length) pushPlan();

  return out.map((item, i) => {
    const prev = out[i - 1];
    const next = out[i + 1];
    const at = item.type === "plan" ? item.created_at : item.row.message.created_at;
    const prevAt = prev ? (prev.type === "plan" ? prev.created_at : prev.row.message.created_at) : null;
    const dayBreak = !prevAt || !sameDay(prevAt, at);
    if (item.type === "plan") return { ...item, dayBreak };
    const row = {
      ...item.row,
      dayBreak,
      firstOfBurst: item.row.firstOfBurst || dayBreak || prev?.type === "plan",
      lastOfBurst: item.row.lastOfBurst || next?.type === "plan",
    };
    return { ...item, row };
  });
}

/** How often the cards refresh for other members' votes while the chat is open and visible. */
export const PLAN_REFRESH_MS = 15_000;

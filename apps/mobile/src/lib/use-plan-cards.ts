import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ApiClientError, type Vote } from "@wibez/core";
import { api } from "./session";
import { useMotionActive } from "./motion";
import {
  PLAN_REFRESH_MS, cardsReducer, initialCardsState, prefsIntent, voteIntent,
  type MemberChoice, type Me,
} from "./plan-card";

const NOBODY: Me = { id: "", display_name: "", avatar_url: null };

/**
 * The chat's plan cards: one group-level read, refreshed every
 * `PLAN_REFRESH_MS` while the chat is focused and the app or tab is visible,
 * and straight after this member's own vote. Votes are optimistic; a refresh
 * never overwrites a choice that is still on its way (see `cardsReducer`).
 */
export function usePlanCards(groupId: string | undefined, me: Me | null) {
  const active = useMotionActive();
  const [state, dispatch] = useReducer(cardsReducer, me ?? NOBODY, initialCardsState);
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const generation = useRef(0);
  const inFlight = useRef(new Set<string>());
  const meId = me?.id;

  useEffect(() => {
    generation.current++;
    inFlight.current = new Set();
    setError(null);
    dispatch({ type: "reset", me: me ?? NOBODY });
    // Only a different group or member resets; a refetched `me` with the same id does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, meId]);

  const refresh = useCallback(async () => {
    if (!groupId || !meId) return;
    const current = generation.current;
    const token = stateRef.current.writeSeq;
    try {
      const data = await api.planCards(groupId);
      if (current !== generation.current) return;
      dispatch({ type: "refreshed", data, token });
      setError(null);
    } catch (e) {
      if (current === generation.current) setError(e instanceof Error ? e.message : "Plans are unavailable");
    }
  }, [groupId, meId]);

  useEffect(() => {
    if (!active || !groupId || !meId) return;
    void refresh();
    const timer = setInterval(() => void refresh(), PLAN_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, groupId, meId, refresh]);

  const send = useCallback(async (planId: string, choice: MemberChoice) => {
    const entry = stateRef.current.plans[planId];
    if (!entry || !choice.vote || inFlight.current.has(planId)) return;
    const current = generation.current;
    inFlight.current.add(planId);
    dispatch({ type: "submit", planId, choice });
    try {
      // Always the version on screen, so a vote on a superseded plan is refused.
      await api.vote(planId, choice.vote, choice.prefs, entry.server.version);
      if (current !== generation.current) return;
      dispatch({ type: "succeeded", planId });
      void refresh();
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiClientError && e.code === "stale_plan_version") {
        let fresh = null;
        try { fresh = (await api.planCards(groupId!)).plans.find((p) => p.id === planId) ?? null; }
        catch { /* The notice still asks for a fresh look; the next refresh brings the plan. */ }
        if (current === generation.current) dispatch({ type: "stale", planId, plan: fresh });
      } else {
        dispatch({ type: "failed", planId,
          notice: `Your answer wasn't saved. ${e instanceof Error ? e.message : "Try again."}` });
      }
    } finally {
      if (current === generation.current) inFlight.current.delete(planId);
    }
  }, [groupId, refresh]);

  const vote = useCallback((planId: string, value: Vote) => {
    const entry = stateRef.current.plans[planId];
    if (!entry || inFlight.current.has(planId)) return;
    const choice = voteIntent(entry, stateRef.current.me, value);
    if (choice) void send(planId, choice);
  }, [send]);

  const togglePref = useCallback((planId: string, index: number) => {
    const entry = stateRef.current.plans[planId];
    if (!entry || inFlight.current.has(planId)) return;
    const intent = prefsIntent(entry, stateRef.current.me, index);
    if (!intent) return;
    if (intent.kind === "draft") dispatch({ type: "draftPrefs", planId, prefs: intent.prefs });
    else void send(planId, intent.choice);
  }, [send]);

  const dismiss = useCallback((planId: string) => dispatch({ type: "dismiss", planId }), []);

  return { state, error, refresh, vote, togglePref, dismiss };
}

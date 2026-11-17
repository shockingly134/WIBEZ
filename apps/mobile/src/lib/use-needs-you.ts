import { useCallback, useEffect, useReducer, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { ApiClientError, type Vote } from "@wibez/core";
import { api, onSessionChange } from "./session";
import { initialNeedsYou, needsYouReducer } from "./needs-you";

/**
 * Home's "Needs you" strip: one read when the screen gains focus (and when the
 * list is pulled to refresh), no timer. An answer is optimistic and sends the
 * plan version on the row. Errors reading the list are silent: the strip simply
 * does not show, because the chat list beneath it is the screen's real content.
 */
export function useNeedsYou(refreshKey: number) {
  const [state, dispatch] = useReducer(needsYouReducer, initialNeedsYou);
  const stateRef = useRef(state);
  stateRef.current = state;
  const generation = useRef(0);
  const inFlight = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    const current = generation.current;
    try {
      const data = await api.plansNeedingVote();
      if (current === generation.current) dispatch({ type: "loaded", data });
    } catch { /* silent by design */ }
  }, []);

  useEffect(() => onSessionChange(() => {
    generation.current++;
    inFlight.current = new Set();
    dispatch({ type: "reset" });
  }), []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    void refresh();
  }, [refreshKey, refresh]);

  const answer = useCallback(async (planId: string, vote: Vote) => {
    const entry = stateRef.current.rows[planId];
    if (!entry || entry.phase.kind !== "idle" || entry.stale || inFlight.current.has(planId)) return;
    const current = generation.current;
    inFlight.current.add(planId);
    dispatch({ type: "submit", planId, vote });
    try {
      // No times: the member has not chosen any, and they can on the card.
      await api.vote(planId, vote, [], entry.plan.version);
      if (current === generation.current) dispatch({ type: "succeeded", planId });
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiClientError && e.code === "stale_plan_version") {
        try {
          const data = await api.plansNeedingVote();
          if (current !== generation.current) return;
          dispatch({ type: "stale", planId, plan: data.plans.find((p) => p.id === planId) ?? null });
          dispatch({ type: "loaded", data });
        } catch {
          if (current === generation.current) dispatch({ type: "stale", planId, plan: null });
        }
      } else {
        dispatch({ type: "failed", planId,
          notice: `Your answer wasn't saved. ${e instanceof Error ? e.message : "Try again."}` });
      }
    } finally {
      inFlight.current.delete(planId);
    }
  }, []);

  const collapse = useCallback((planId: string) => dispatch({ type: "collapse", planId }), []);
  /** After the collapse: drop the row, then read again so a waiting plan beyond the ten can step in. */
  const remove = useCallback((planId: string) => { dispatch({ type: "remove", planId }); void refresh(); }, [refresh]);

  return { state, answer, collapse, remove };
}

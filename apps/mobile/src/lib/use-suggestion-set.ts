import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { SuggestionReaction, SuggestionSet } from "@wibez/core";
import { api, onSessionChange } from "./session";
import { clearPendingVenueGenerations, completeVenueSuggestions, withVenueDeadline, VENUE_SUGGESTIONS_SCHEMA } from "../ai/venue-suggestions";
import { MODE } from "../ai/router";
import { appendLedger, ledgerEntry } from "../ai/ledger";
import { useMotionActive } from "./motion";
import {
  CARD_REFRESH_MS, SUGGESTION_COPY, errorCode, initialReactions, pollDecision, reactionsReducer, suggestionErrorText, visibleOptions,
  type PollStop,
} from "./plan-suggestions";

/**
 * The review screen's view of one set. It fetches when the screen comes into
 * view and keeps polling while a run is in flight, but only while the screen is
 * focused and the app or tab is visible (`useMotionActive`). Leaving or hiding
 * cancels the timer; returning fetches again at once. `pollDecision` holds the
 * rules (interval, 16-minute limit, three failures in a row).
 */
export function useSuggestionPolling(setId: string | undefined) {
  const active = useMotionActive();
  const [set, setSet] = useState<SuggestionSet | null>(null);
  const [stage, setStage] = useState<"searching" | "generating">("searching");
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [stop, setStop] = useState<PollStop | null>(null);
  const [restarts, setRestarts] = useState(0);
  const latest = useRef<SuggestionSet | null>(null);
  const run = useRef({ startedAt: Date.now(), polls: 0, errors: 0 });

  useEffect(() => onSessionChange(() => { clearPendingVenueGenerations(); latest.current = null; setSet(null); setGone(false); setError(null); }), []);

  useEffect(() => {
    if (!active || !setId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let notFound = false;
      try {
        let next = await api.suggestions.getSuggestionSet(setId);
        if (stopped) return;
        latest.current = next;
        setSet(next);
        if (next.generating_version) {
          next = await completeVenueSuggestions(api.suggestions, next, input => {
            if (!stopped) setStage("generating");
            return withVenueDeadline(async () => {
              const firebase = await import("../ai/firebase-ai");
              const config = await firebase.initHybrid();
              if (!config.aiEnabled || !config.cloudEnabled || !firebase.hybridSupported) throw new Error("Cloud Gemini cannot run here.");
              const output = await firebase.generate({ mode: MODE.ONLY_IN_CLOUD, system: input.system, prompt: input.prompt, schema: VENUE_SUGGESTIONS_SCHEMA, cloudModel: input.model });
              // The Privacy ledger lists this call: public plan fields and search results only, never chat.
              const task = input.version > 1 ? "refine_options" : "compose_options";
              appendLedger(ledgerEntry({ at: new Date(), task, route: { kind: "model", mode: MODE.ONLY_IN_CLOUD, reason: "Public plan fields and search results" },
                source: output.source, fieldsSent: ["plan fields", "search results"], promptChars: input.system.length + input.prompt.length }));
              return output.text;
            });
          });
          if (stopped) return;
        }
        run.current.errors = 0;
        latest.current = next;
        setSet(next);
        setError(null);
      } catch (e) {
        if (stopped) return;
        run.current.errors += 1;
        notFound = errorCode(e) === "suggestion_set_not_found";
        if (notFound) setGone(true);
        setError(suggestionErrorText(e));
      }
      run.current.polls += 1;
      const decision = pollDecision({
        set: latest.current, active: true, startedAt: run.current.startedAt, now: Date.now(),
        polls: run.current.polls, consecutiveErrors: run.current.errors,
      });
      setStop(notFound ? "errors" : decision.stop);
      if (!stopped && !notFound && decision.poll) timer = setTimeout(() => void tick(), decision.delayMs);
    };
    void tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [active, setId, restarts]);

  /** A run has just started (a refine): count from now and poll again. */
  const restart = useCallback(() => {
    run.current = { startedAt: Date.now(), polls: 0, errors: 0 };
    setStop(null);
    setStage("searching");
    setRestarts((n) => n + 1);
  }, []);

  /** Take a set the API just returned (remove, share, refine) as the current one. */
  const accept = useCallback((next: SuggestionSet) => {
    latest.current = next;
    setSet(next);
    setError(null);
  }, []);

  return { set, error, gone, stop, active, stage, accept, restart };
}

/**
 * A chat card's set. The card renders from the API, not from the message: it
 * loads when shown, again when the message's `version` changes (a refine), and
 * every 20 seconds while the chat is in view so other members' reactions
 * arrive. Reactions are optimistic with rollback (see `reactionsReducer`).
 */
export function useSuggestionCard(setId: string, metaVersion: number) {
  const active = useMotionActive();
  const [set, setSet] = useState<SuggestionSet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [reactions, dispatch] = useReducer(reactionsReducer, undefined, initialReactions);
  const [reactError, setReactError] = useState<string | null>(null);
  const reactionsRef = useRef(reactions);
  reactionsRef.current = reactions;
  const generation = useRef(0);

  const accept = useCallback((next: SuggestionSet) => {
    setSet(next);
    setError(null);
    dispatch({ type: "load", suggestions: visibleOptions(next) });
  }, []);

  const refresh = useCallback(async () => {
    const current = generation.current;
    try {
      const next = await api.suggestions.getSuggestionSet(setId);
      if (current !== generation.current) return;
      accept(next);
    } catch (e) {
      if (current !== generation.current) return;
      if (errorCode(e) === "suggestion_set_not_found") setGone(true);
      setError(suggestionErrorText(e));
    }
  }, [setId, accept]);

  useEffect(() => {
    generation.current += 1;
    setSet(null); setError(null); setGone(false); setReactError(null);
    dispatch({ type: "load", suggestions: [] });
  }, [setId]);
  useEffect(() => onSessionChange(() => { generation.current += 1; setSet(null); setGone(false); }), []);

  // On show, and whenever a refine changes the message's version.
  useEffect(() => {
    if (!active) return;
    void refresh();
    // Only the version is a trigger; `refresh` is stable per set.
  }, [active, metaVersion, refresh]);

  // Quietly, while the chat is in view.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), CARD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const react = useCallback(async (suggestionId: string, tapped: SuggestionReaction) => {
    const before = reactionsRef.current;
    const entry = before.entries[suggestionId];
    if (!entry || before.pending[suggestionId]) return;
    const current = generation.current;
    setReactError(null);
    dispatch({ type: "tap", id: suggestionId, tapped });
    // The same decision the reducer made: tapping your own reaction clears it.
    const next = entry.mine === tapped ? null : tapped;
    try {
      const saved = await api.suggestions.reactToSuggestion(suggestionId, next);
      if (current !== generation.current) return;
      dispatch({ type: "saved", id: suggestionId, reaction: saved.reaction, reactions: saved.reactions });
    } catch (e) {
      if (current !== generation.current) return;
      dispatch({ type: "failed", id: suggestionId });
      const outdated = errorCode(e) === "suggestion_outdated";
      setReactError(outdated ? suggestionErrorText(e) : SUGGESTION_COPY.reactFailed);
      if (outdated) void refresh();
    }
  }, [refresh]);

  return { set, error, gone, reactions, reactError, setReactError, refresh, accept, react };
}

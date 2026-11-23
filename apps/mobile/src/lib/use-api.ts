import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { onSessionChange } from "./session";

/** Refetch on navigation focus and identity changes. Ignore responses from an old
 * route/account, and clear previous account data before displaying new results. */
export function useApi<T>(fetcher: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [identity, setIdentity] = useState(0);
  const generation = useRef(0);
  useEffect(() => onSessionChange(() => { generation.current++; setData(null); setError(null); setLoading(true); setIdentity(v => v + 1); }), []);
  const run = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true); setError(null);
    try { const value = await fetcher(); if (current === generation.current) setData(value); }
    catch (e) { if (current === generation.current) setError(e instanceof Error ? e.message : "Something went wrong"); }
    finally { if (current === generation.current) setLoading(false); }
  }, [...deps, identity]);
  useFocusEffect(useCallback(() => { void run(); return () => { generation.current++; }; }, [run]));
  return { data, error, loading, reload: run };
}

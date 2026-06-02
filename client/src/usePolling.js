import { useCallback, useEffect, useRef, useState } from 'react';

// Polls `fetcher` every `intervalMs`. Crucially, it KEEPS the previous data on
// screen while a new request is in flight or when one fails — the dashboard
// never blanks out between polls.
//
// Returns: { data, error, lastUpdated, stale, isFetching }
export function usePolling(fetcher, intervalMs) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [stale, setStale] = useState(false);
  const [isFetching, setIsFetching] = useState(false);

  // Keep the latest fetcher without re-subscribing the interval.
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const tick = useCallback(async () => {
    setIsFetching(true);
    try {
      const result = await fetcherRef.current();
      setData(result); // replace only on success — prior data stays otherwise
      setStale(Boolean(result?.stale));
      setLastUpdated(result?.lastUpdated || new Date().toISOString());
      setError(result?.stale ? result?.error || 'Showing last good data.' : null);
    } catch (err) {
      setError(err.message || 'Failed to fetch.');
      // Intentionally do NOT clear `data` — keep showing the last good values.
    } finally {
      setIsFetching(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = () => {
      if (!cancelled) tick();
    };
    run(); // immediate first load
    const id = setInterval(run, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tick, intervalMs]);

  return { data, error, lastUpdated, stale, isFetching };
}

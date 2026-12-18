import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isSessionError, messageOf } from './api';

export type LoadResult<T> = {
  data: T | null;
  initial: boolean;
  refreshing: boolean;
  error: string;
  refresh: (quiet?: boolean) => Promise<void>;
};

type Snapshot<T> = { key: string; data: T };
const offlineMessage =
  'Could not connect. Showing the last loaded data, which may be out of date.';

export function useLoad<T>(
  load: () => Promise<T>,
  onExpired: () => void,
  active = true,
  key = 'default',
): LoadResult<T> {
  const cache = useRef(new Map<string, T>());
  const [snapshot, setSnapshot] = useState<Snapshot<T> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState(false);
  const seq = useRef(0);
  const data =
    snapshot?.key === key ? snapshot.data : (cache.current.get(key) ?? null);
  const request = useCallback(
    async (quiet = false) => {
      const id = ++seq.current;
      if (!quiet) setError('');
      setRefreshing(true);
      try {
        const latest = await load();
        if (id !== seq.current) return;
        cache.current.delete(key);
        cache.current.set(key, latest);
        if (cache.current.size > 8) {
          const oldest = cache.current.keys().next().value;
          if (oldest !== undefined) cache.current.delete(oldest);
        }
        setSnapshot({ key, data: latest });
        setError('');
      } catch (err) {
        if (id !== seq.current) return;
        if (isSessionError(err)) onExpired();
        else if (!quiet)
          setError(
            err instanceof ApiError &&
              err.status === 0 &&
              cache.current.has(key)
              ? offlineMessage
              : messageOf(err),
          );
      } finally {
        if (id === seq.current) {
          setStarted(true);
          setRefreshing(false);
        }
      }
    },
    [load, onExpired, key],
  );

  useEffect(() => {
    if (active) void request();
    else setRefreshing(false);
    return () => {
      seq.current += 1;
    };
  }, [active, request]);

  return {
    data,
    initial: !data && ((!started && active) || refreshing),
    refreshing,
    error,
    refresh: request,
  };
}

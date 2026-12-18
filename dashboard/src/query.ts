import { useCallback, useEffect, useState } from 'react';
import type { DashboardRequest } from './api';

export function useQuery<T>(
  path: string | null,
  request: DashboardRequest,
  invalidation: number,
  keepPrevious = false,
) {
  const [attempt, setAttempt] = useState(0);
  const queryKey = path === null ? '' : `${path}|${attempt}|${invalidation}`;
  const [state, setState] = useState<{
    key: string;
    path?: string;
    value?: T;
    error?: string;
  }>({ key: '' });
  const retry = useCallback(() => setAttempt((x) => x + 1), []);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void request<T>(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted)
          setState({ key: queryKey, path, value });
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          (error instanceof DOMException && error.name === 'AbortError')
        )
          return;
        setState({
          key: queryKey,
          path,
          error: error instanceof Error ? error.message : 'Please try again.',
        });
      });
    return () => controller.abort();
  }, [path, queryKey, request]);

  const settled = state.key === queryKey;
  const value =
    settled || (keepPrevious && state.path === path) ? state.value : undefined;
  return {
    value,
    error: settled ? state.error : undefined,
    loading: !!path && !settled && value === undefined,
    retry,
  };
}

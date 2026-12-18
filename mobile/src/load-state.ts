import { ApiError, isSessionError, messageOf } from './api';

export const offlineMessage =
  'Could not connect. Showing the last loaded data, which may be out of date.';
export const cacheLimit = 8;

export function recordLoaded<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > cacheLimit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export function loadFailureMessage(
  error: unknown,
  hasCached: boolean,
  quiet: boolean,
): string | null {
  if (quiet || isSessionError(error)) return null;
  return error instanceof ApiError && error.status === 0 && hasCached
    ? offlineMessage
    : messageOf(error);
}

export function isInitialLoad(
  hasData: boolean,
  started: boolean,
  active: boolean,
  refreshing: boolean,
) {
  return !hasData && ((!started && active) || refreshing);
}

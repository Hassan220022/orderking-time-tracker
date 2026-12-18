import {
  ApiError,
  request,
  type BlobRequestOptions,
  type BlobResult,
  type DashboardRequest,
  type RequestOptions,
  type Profile,
  type Session,
} from './api';

const SESSION_KEY = 'orderking-dashboard-session';
const THEME_KEY = 'orderking-theme';
const REFRESH_LEAD_MS = 30_000;
const SESSION_EXPIRED = 'Your session expired. Sign in again to continue.';
const ROLE_REVOKED =
  'Your manager or admin access changed. Sign in again to continue.';

function storage(name: 'sessionStorage' | 'localStorage'): Storage | null {
  try {
    return window[name];
  } catch {
    return null;
  }
}

function get(store: Storage | null, key: string) {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function set(store: Storage | null, key: string, value: string | null) {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, value);
  } catch {
    // A storage restriction should not prevent use of the current tab.
  }
}

function validSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const token = value as Partial<Session>;
  return (
    typeof token.access_token === 'string' &&
    token.access_token.length > 0 &&
    typeof token.expires_at === 'number' &&
    Number.isFinite(token.expires_at) &&
    (token.refresh_token === undefined ||
      (typeof token.refresh_token === 'string' &&
        token.refresh_token.length > 0))
  );
}

export function readSession(): Session | null {
  try {
    const saved: unknown = JSON.parse(
      get(storage('sessionStorage'), SESSION_KEY) ?? 'null',
    );
    if (
      validSession(saved) &&
      (saved.refresh_token || saved.expires_at * 1000 > Date.now())
    ) {
      return saved;
    }
  } catch {
    // An old/corrupt saved session is equivalent to being signed out.
  }
  set(storage('sessionStorage'), SESSION_KEY, null);
  return null;
}

export function storeSession(value: Session | null) {
  set(
    storage('sessionStorage'),
    SESSION_KEY,
    value ? JSON.stringify(value) : null,
  );
}

export function readTheme(): 'light' | 'dark' {
  return get(storage('localStorage'), THEME_KEY) === 'dark' ? 'dark' : 'light';
}

export function storeTheme(theme: 'light' | 'dark') {
  set(storage('localStorage'), THEME_KEY, theme);
}

type SessionClientOptions = {
  initial: Session | null;
  onRefresh: (session: Session) => void;
  onInvalid: (reason: string) => void;
};

export function createSessionClient({
  initial,
  onRefresh,
  onInvalid,
}: SessionClientOptions) {
  let session = initial;
  let generation = 0;
  let serverOffset = 0;
  let flight: { generation: number; task: Promise<Session> } | undefined;

  function sinceRefresh() {
    return session
      ? session.expires_at * 1000 - (Date.now() + serverOffset)
      : 0;
  }

  function millisecondsUntilRefresh() {
    return sinceRefresh() - (session?.refresh_token ? REFRESH_LEAD_MS : 0);
  }

  function observeDate(date: string | null) {
    if (!date) return;
    const estimate = Date.parse(date) - Date.now();
    if (Number.isFinite(estimate)) serverOffset = estimate;
  }

  function replace(value: Session | null) {
    generation += 1;
    serverOffset = 0;
    session = value;
  }

  function assertActive(expected: number, signal?: AbortSignal): Session {
    signal?.throwIfAborted();
    if (expected !== generation)
      throw new DOMException('Session changed', 'AbortError');
    if (!session) throw new ApiError(401, SESSION_EXPIRED);
    return session;
  }

  function invalidate(expected: number, status: 401 | 403): never {
    const message = status === 403 ? ROLE_REVOKED : SESSION_EXPIRED;
    if (generation === expected) {
      replace(null);
      onInvalid(message);
    }
    throw new ApiError(status, message);
  }

  async function refresh(
    expected = generation,
    triedAccessToken?: string,
  ): Promise<Session> {
    const previous = assertActive(expected);
    if (
      triedAccessToken !== undefined &&
      previous.access_token !== triedAccessToken
    )
      return previous;
    if (flight?.generation === expected) return flight.task;
    if (!previous.refresh_token) return invalidate(expected, 401);
    const task = (async () => {
      try {
        const next = await request<Session & { user?: Profile }>(
          '/auth/refresh',
          {
            method: 'POST',
            body: { refresh_token: previous.refresh_token },
            observeDate: (date) => {
              if (generation === expected) observeDate(date);
            },
          },
        );
        assertActive(expected);
        if (!validSession(next) || !next.refresh_token)
          throw new ApiError(502, 'The session could not be renewed.');
        if (
          next.user &&
          next.user.role !== 'admin' &&
          next.user.role !== 'manager'
        )
          return invalidate(expected, 403);
        const rotated = {
          access_token: next.access_token,
          refresh_token: next.refresh_token,
          expires_at: next.expires_at,
        };
        session = rotated;
        onRefresh(rotated);
        return rotated;
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        )
          return invalidate(expected, error.status);
        throw error;
      } finally {
        if (flight?.generation === expected) flight = undefined;
      }
    })();
    flight = { generation: expected, task };
    return task;
  }

  async function authenticated(
    path: string,
    opts: BlobRequestOptions,
  ): Promise<BlobResult>;
  async function authenticated<T = unknown>(
    path: string,
    opts?: RequestOptions,
  ): Promise<T>;
  async function authenticated<T>(
    path: string,
    opts: RequestOptions = {},
  ): Promise<T | BlobResult> {
    const expected = generation;
    let used = assertActive(expected, opts.signal);
    if (millisecondsUntilRefresh() <= 0) {
      try {
        used = await refresh(expected);
      } catch (error) {
        if (!session || sinceRefresh() <= 0 || generation !== expected)
          throw error;
        // A transient refresh outage needn't block a still-valid access token.
      }
      assertActive(expected, opts.signal);
    }
    function call(current: Session) {
      return request<T>(path, {
        ...opts,
        session: current,
        observeDate: (date) => {
          if (generation === expected) observeDate(date);
        },
      });
    }
    try {
      const result = await call(used);
      assertActive(expected, opts.signal);
      return result;
    } catch (error) {
      assertActive(expected, opts.signal);
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 403) return invalidate(expected, 403);
      if (error.status !== 401) throw error;
    }

    // A protected route rejects auth before mutating or exporting. Retry an
    // explicit 401 once; transport errors and other failures are never replayed.
    const renewed = await refresh(expected, used.access_token);
    assertActive(expected, opts.signal);
    try {
      const result = await call(renewed);
      assertActive(expected, opts.signal);
      return result;
    } catch (error) {
      assertActive(expected, opts.signal);
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      )
        return invalidate(expected, error.status);
      throw error;
    }
  }
  const dashboardRequest: DashboardRequest = authenticated;
  return {
    request: dashboardRequest,
    replace,
    refresh,
    millisecondsUntilRefresh,
  };
}

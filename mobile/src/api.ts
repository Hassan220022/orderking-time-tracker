import { AuthCoordinator, parseSession, type Session } from './auth-shared';

export type Role = 'employee' | 'admin' | 'manager';
export type { Session } from './auth-shared';
export type AuthResult = {
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number | null;
};
export type Profile = {
  id: string;
  name: string;
  role: Role;
  weekly_target_hours: number;
  avatar_url?: string | null;
};
export type Shift = {
  id: string;
  user_id: string;
  planned_start: string;
  planned_end: string;
  location: string | null;
  status: 'scheduled' | 'cancelled';
};
export type Break = {
  id: string;
  time_entry_id: string;
  start_at: string;
  end_at: string | null;
};
export type Rule = {
  id: string;
  min_work_minutes: number;
  required_break_minutes: number;
};
export type EntryStatus = 'pending' | 'approved' | 'corrected';
export type Entry = {
  id: string;
  user_id: string;
  shift_id: string | null;
  clock_in: string;
  clock_out: string | null;
  status: EntryStatus;
  corrected_by: string | null;
  correction_note: string | null;
  breaks: Break[];
  worked_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
  break_warning: string | boolean | null;
  shift?: Shift | null;
};
export type Items<T> = { items: T[] };
export type EntryPage = Items<Entry> & {
  page: number;
  limit: number;
  total: number;
};
export type Current = { entry: Entry | null };
export const businessZone =
  process.env.EXPO_PUBLIC_BUSINESS_TIME_ZONE?.trim() || 'Africa/Cairo';
const configuredUrl = () =>
  (
    process.env.EXPO_PUBLIC_API_URL ||
    process.env.EXPO_PUBLIC_API_BASE_URL ||
    ''
  ).replace(/\/+$/, '');
const configuredTimeout = Number(process.env.EXPO_PUBLIC_API_TIMEOUT_MS);
const timeoutOverride =
  Number.isFinite(configuredTimeout) &&
  configuredTimeout >= 5_000 &&
  configuredTimeout <= 90_000
    ? configuredTimeout
    : undefined;
let offset = 0;
export const serverNow = () => Date.now() + offset;
const auth = new AuthCoordinator();
export const setApiSession = (
  session: Session | null,
  onSession?: (session: Session) => void,
) => auth.setSession(session, onSession);
export const isActiveApiSession = (token: string) =>
  auth.current(token) !== null;

export type ApiClient = {
  request: <T>(path: string, options?: Omit<Options, 'token'>) => Promise<T>;
};

/**
 * A request client bound to one sign-in. Its object identity survives access
 * token rotation, so screens can keep it in hook dependencies without
 * cancelling and repeating requests.
 */
export function createApiClient(): ApiClient {
  const identity = auth.activeIdentity();
  return {
    request<T>(path: string, options: Omit<Options, 'token'> = {}) {
      const session = identity ? auth.sessionFor(identity) : null;
      if (!session)
        return Promise.reject(
          new ApiError(401, 'Your sign-in is no longer active.'),
        );
      return api<T>(path, { ...options, token: session.access_token });
    },
  };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Options = {
  method?: 'GET' | 'POST' | 'PATCH';
  token?: string;
  body?: unknown;
};
export function isSessionError(error: unknown) {
  return (
    error instanceof ApiError && (error.status === 401 || error.status === 403)
  );
}

export function refreshApiSession(token: string) {
  return auth.refresh(token, async (refreshToken) => {
    const payload = await rawApi<unknown>('/auth/refresh', {
      method: 'POST',
      body: { refresh_token: refreshToken },
    });
    const session = parseSession(payload);
    if (!session)
      throw new ApiError(
        502,
        'Session refresh did not return valid credentials.',
      );
    return session;
  });
}

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  if (!options.token) return rawApi<T>(path, options);
  const active = auth.current(options.token);
  if (!active) throw new ApiError(401, 'Your sign-in is no longer active.');
  let token = active.access_token;
  if (active.expires_at * 1000 <= serverNow()) {
    const refreshed = await refreshApiSession(token);
    if (!refreshed)
      throw new ApiError(401, 'Your sign-in is no longer active.');
    token = refreshed.access_token;
  }
  try {
    return await rawApi<T>(path, { ...options, token });
  } catch (error) {
    // Replay only an explicit authentication rejection from protected middleware,
    // never a timed-out, disconnected or ambiguous clock mutation.
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    const refreshed = await refreshApiSession(token);
    if (!refreshed) throw error;
    return rawApi<T>(path, { ...options, token: refreshed.access_token });
  }
}

async function rawApi<T>(
  path: string,
  { method = 'GET', token, body }: Options = {},
): Promise<T> {
  const url = configuredUrl();
  if (!url)
    throw new ApiError(0, 'Set EXPO_PUBLIC_API_URL before launching the app.');
  const controller = new AbortController();
  const start = Date.now();
  // A timed-out mutation may have committed. The clock refreshes server state rather than replaying it.
  const timeout = setTimeout(
    () => controller.abort(),
    timeoutOverride ?? (method === 'GET' ? 15_000 : 30_000),
  );
  try {
    const result = await fetch(url + path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const date = result.headers.get('date');
    const estimated = date ? Date.parse(date) : NaN;
    if (Number.isFinite(estimated) && Date.now() - start <= 2000)
      offset = estimated + 500 - (Date.now() + start) / 2;
    let payload: unknown = null;
    try {
      payload = await result.json();
    } catch {
      /* non-JSON failures are handled below */
    }
    if (!result.ok) {
      const message =
        typeof payload === 'object' &&
        payload &&
        'message' in payload &&
        typeof payload.message === 'string'
          ? payload.message
          : `Request failed (${result.status}).`;
      throw new ApiError(result.status, message);
    }
    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (controller.signal.aborted)
      throw new ApiError(
        0,
        'The server took too long to respond. Refresh before retrying.',
      );
    throw new ApiError(
      0,
      'Could not reach the server. Check your connection and try again.',
    );
  } finally {
    clearTimeout(timeout);
  }
}

export const messageOf = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.';

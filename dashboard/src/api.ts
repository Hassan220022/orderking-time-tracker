import { createClient } from '@supabase/supabase-js';

export type Role = 'employee' | 'manager' | 'admin';
export type Status = 'pending' | 'approved' | 'corrected';
export type Profile = {
  id: string;
  name: string;
  role: Role;
  avatar_url?: string | null;
  weekly_target_hours: number;
};
export type Employee = Pick<Profile, 'id' | 'name'> &
  Partial<Pick<Profile, 'role' | 'avatar_url'>>;
export type Shift = {
  id: string;
  user_id: string;
  planned_start: string;
  planned_end: string;
  location: string;
  status: 'scheduled' | 'planned' | 'cancelled' | 'canceled';
  employee?: Employee;
};
export type Break = {
  id: string;
  time_entry_id: string;
  start_at: string;
  end_at: string | null;
};
export type Entry = {
  id: string;
  user_id: string;
  shift_id: string | null;
  clock_in: string;
  clock_out: string | null;
  status: Status;
  corrected_by: string | null;
  correction_note: string | null;
  breaks: Break[];
  worked_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
  break_warning: string | boolean | null;
  employee?: Employee;
  shift?: Shift | null;
};
export type Page<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
};
export type Report = {
  items: {
    period: string;
    hours: number;
    overtime_hours: number;
    late_arrivals: number;
  }[];
  kpis: {
    clocked_in_now: number;
    hours_this_week: number;
    overtime_hours: number;
    late_arrivals_today: number;
  };
};
export type Session = {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
};

const url = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(
  /\/$/,
  '',
);
const realtimeUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const realtimeKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as
  | string
  | undefined;
export const realtime =
  realtimeUrl && realtimeKey
    ? createClient(realtimeUrl, realtimeKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      })
    : null;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const qs = (
  entries: Record<string, string | number | boolean | undefined>,
) => {
  const search = new URLSearchParams();
  Object.entries(entries).forEach(([key, value]) => {
    if (value !== '' && value !== undefined) search.set(key, String(value));
  });
  return search.size ? '?' + search.toString() : '';
};
export type BlobResult = {
  blob: Blob;
  filename: string | null;
};
export type RequestOptions = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  as?: 'blob';
};
export type BlobRequestOptions = RequestOptions & { as: 'blob' };
export type DashboardRequest = {
  (path: string, opts: BlobRequestOptions): Promise<BlobResult>;
  <T = unknown>(path: string, opts?: RequestOptions): Promise<T>;
};

function sanitizeFilename(value: string): string | null {
  const cleaned = value
    .trim()
    .replace(/^.*[/\\]/, '')
    .trim();
  return cleaned || null;
}

export function parseContentDispositionFilename(
  header: string | null,
): string | null {
  if (!header) return null;
  const extMatch = /(?:^|;)\s*filename\*\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(
    header,
  );
  if (extMatch) {
    const raw = (extMatch[1] ?? extMatch[2]).trim();
    const rfc5987 = /^[^']*'[^']*'(.*)$/.exec(raw);
    const encoded = rfc5987 ? rfc5987[1] : raw;
    let decoded = encoded;
    try {
      decoded = decodeURIComponent(encoded);
    } catch {
      decoded = encoded;
    }
    const cleaned = sanitizeFilename(decoded);
    if (cleaned) return cleaned;
  }
  const match =
    /(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]+))/i.exec(header);
  if (match) {
    const raw =
      match[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : match[2];
    const cleaned = sanitizeFilename(raw);
    if (cleaned) return cleaned;
  }
  return null;
}

export async function request(
  path: string,
  opts: BlobRequestOptions & {
    session?: Session;
    observeDate?: (date: string | null) => void;
  },
): Promise<BlobResult>;
export async function request<T>(
  path: string,
  opts?: RequestOptions & {
    session?: Session;
    observeDate?: (date: string | null) => void;
  },
): Promise<T>;
export async function request<T>(
  path: string,
  opts: RequestOptions & {
    session?: Session;
    observeDate?: (date: string | null) => void;
  } = {},
): Promise<T | BlobResult> {
  const headers = new Headers();
  if (opts.session)
    headers.set('Authorization', 'Bearer ' + opts.session.access_token);
  if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(url + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (cause) {
    if (opts.signal?.aborted) throw cause;
    throw new ApiError(
      0,
      'The server could not be reached. Check your connection and try again.',
    );
  }
  opts.observeDate?.(response.headers.get('date'));
  if (!response.ok) {
    const message = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      typeof message.message === 'string'
        ? message.message
        : `The request failed (${response.status}).`,
    );
  }
  if (opts.as === 'blob') {
    return {
      blob: await response.blob(),
      filename: parseContentDispositionFilename(
        response.headers.get('content-disposition'),
      ),
    };
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export type ProviderError = {
  code?: string;
  name?: string;
  message: string;
  status?: number;
  details?: string | null;
};
export function isProviderUnavailable(error?: ProviderError | null) {
  return (
    !!error &&
    (error.status === 0 ||
      (error.status ?? 0) >= 500 ||
      ['AuthRetryableFetchError', 'TimeoutError', 'AbortError'].includes(
        error.name ?? '',
      ))
  );
}
export function requireResult<T>(result: {
  data: T;
  error: ProviderError | null;
}): T {
  if (!result.error) return result.data;
  const error = result.error;
  const code = error.code ?? '';
  const match = /^PT(400|401|403|404|409)$/.exec(code);
  if (match) throw new HttpError(Number(match[1]), error.message);
  if (['23505', '23503', '23P01'].includes(code))
    throw new HttpError(409, 'This change conflicts with an existing record.');
  if (['23514', '22007', '22008', '22P02'].includes(code))
    throw new HttpError(400, 'The supplied data is invalid.');
  if (code === '42501' || error.status === 403)
    throw new HttpError(403, 'You do not have access to this resource.');
  if (['PGRST301', 'PGRST303'].includes(code) || error.status === 401)
    throw new HttpError(401, 'Sign in again to continue.');
  if (isProviderUnavailable(error))
    throw new HttpError(503, 'Supabase is temporarily unavailable.');
  throw new HttpError(502, 'The database could not complete the request.');
}

export const parseBody = <S extends z.ZodType>(
  req: FastifyRequest,
  schema: S,
) => schema.parse(req.body ?? {});
export const parseQuery = <S extends z.ZodType>(
  req: FastifyRequest,
  schema: S,
) => schema.parse(req.query ?? {});

type RangeResult<T> = {
  data: T[] | null;
  error: ProviderError | null;
  count?: number | null;
};
export async function pageOrEmpty<T>(
  result: RangeResult<T>,
  count: () => Promise<number>,
) {
  if (result.error?.code === 'PGRST103') {
    return { items: [] as T[], total: result.count ?? (await count()) };
  }
  return { items: requireResult(result) ?? [], total: result.count ?? 0 };
}

export async function collectBatches<T>(
  range: (first: number, last: number) => PromiseLike<RangeResult<T>>,
  size = 500,
) {
  if (!Number.isInteger(size) || size < 1 || size > 1000)
    throw new RangeError('Batch size must be between 1 and 1000.');
  const items: T[] = [];
  for (let first = 0; ; first += size) {
    if (first >= 100_000)
      throw new HttpError(503, 'The requested result set is too large.');
    const result = await range(first, first + size - 1);
    // Exact multiples of a page size may produce a final 416 instead of [].
    if (result.error?.code === 'PGRST103') break;
    const batch = requireResult(result) ?? [];
    items.push(...batch);
    if (
      batch.length < size ||
      (result.count != null && items.length >= result.count)
    )
      break;
  }
  return items;
}

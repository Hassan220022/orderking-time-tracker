import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createClient, type Session, type User } from '@supabase/supabase-js';
import type { Config } from './config.js';
import {
  HttpError,
  isProviderUnavailable,
  parseBody,
  requireResult,
  type ProviderError,
} from './http.js';
import { v } from './validation.js';

const authResponse = (session: Session | null, user: User | null) => ({
  access_token: session?.access_token ?? null,
  refresh_token: session?.refresh_token ?? null,
  expires_at:
    session?.expires_at ??
    (session ? Math.floor(Date.now() / 1000) + session.expires_in : null),
  user: user ? { id: user.id, email: user.email ?? null } : null,
});

function rate(max: number) {
  return { rateLimit: { max, timeWindow: '1 minute' } };
}
function authRateError(error: ProviderError | null) {
  if (isProviderUnavailable(error))
    throw new HttpError(
      503,
      'Authentication service is temporarily unavailable.',
    );
  if (error?.status === 429)
    throw new HttpError(
      429,
      'Too many authentication requests. Try again shortly.',
    );
}
function bearer(req: FastifyRequest) {
  const token = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(
    req.headers.authorization ?? '',
  )?.[1];
  if (!token || token.length > 8192)
    throw new HttpError(401, 'Sign in to continue.');
  return token;
}

export type Role = 'employee' | 'manager' | 'admin';
export type ProfileRow = {
  id: string;
  name: string;
  role: Role;
  weekly_target_hours: number;
  avatar_path: string | null;
};
export const fields = 'id,name,role,weekly_target_hours,avatar_path';
export const publicProfile = (
  profile: ProfileRow,
  avatarUrl: string | null = null,
) => ({
  id: profile.id,
  name: profile.name,
  role: profile.role,
  weekly_target_hours: profile.weekly_target_hours,
  avatar_url: avatarUrl,
});
export function registerAuth(
  app: FastifyInstance,
  config: Config,
  transport: typeof fetch,
) {
  const makeClient = (token?: string) =>
    createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
      global: {
        fetch: (input, init) => {
          const timeout = AbortSignal.timeout(config.SUPABASE_TIMEOUT_MS);
          const upstream =
            init?.signal ?? (input instanceof Request ? input.signal : null);
          return transport(input, {
            ...init,
            signal: upstream ? AbortSignal.any([upstream, timeout]) : timeout,
          });
        },
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

  async function protect(req: FastifyRequest, supervisor = false) {
    const token = bearer(req);
    const db = makeClient(token);
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) {
      authRateError(error);
      throw new HttpError(
        401,
        'Your session is no longer valid. Sign in again.',
      );
    }
    const profile = requireResult(
      await db
        .from('profiles')
        .select(fields)
        .eq('id', data.user.id)
        .maybeSingle(),
    ) as ProfileRow | null;
    if (!profile)
      throw new HttpError(
        403,
        'No Time Tracker profile is associated with this account.',
      );
    const role = profile.role;
    if (
      supervisor &&
      (!['admin', 'manager'].includes(role) ||
        data.user.app_metadata.role !== role)
    )
      throw new HttpError(403, 'Manager or administrator access is required.');
    return { uid: data.user.id, role, profile, db };
  }

  function requireRecovery() {
    if (!config.PASSWORD_RESET_ENABLED)
      throw new HttpError(
        503,
        'Password reset is not configured for this deployment.',
      );
  }

  app.post('/auth/register', { config: rate(10) }, async (req, reply) => {
    const { email, password, name } = parseBody(req, v.register);
    const result = await makeClient().auth.signUp({
      email,
      password,
      options: { data: { name } },
    });
    const error = result.error;
    // Account-specific provider policy and cooldowns must not identify an account.
    if (isProviderUnavailable(error)) authRateError(error);
    if (error?.code === 'signup_disabled')
      throw new HttpError(
        503,
        'Registration is not available for this deployment.',
      );
    if (error?.code === 'weak_password')
      throw new HttpError(
        400,
        'Choose a password that meets the password policy.',
      );
    return reply.code(201).send(authResponse(null, null));
  });

  app.post('/auth/login', { config: rate(20) }, async (req) => {
    const result = await makeClient().auth.signInWithPassword(
      parseBody(req, v.login),
    );
    authRateError(result.error);
    if (result.error || !result.data.session)
      throw new HttpError(
        401,
        'Email or password is incorrect, or the email is not confirmed.',
      );
    return authResponse(result.data.session, result.data.user);
  });

  app.post('/auth/refresh', { config: rate(35) }, async (req) => {
    const result = await makeClient().auth.refreshSession(
      parseBody(req, v.refresh),
    );
    authRateError(result.error);
    if (result.error || !result.data.session)
      throw new HttpError(
        401,
        'This session cannot be renewed. Sign in again.',
      );
    return authResponse(result.data.session, result.data.user);
  });

  app.post('/auth/forgot-password', { config: rate(8) }, async (req) => {
    requireRecovery();
    const { email } = parseBody(req, v.forgot);
    const { error } = await makeClient().auth.resetPasswordForEmail(email);
    if (isProviderUnavailable(error)) authRateError(error);
    return {
      message:
        'If the account is eligible, you will receive a password reset code.',
    };
  });

  app.post('/auth/reset-password', { config: rate(8) }, async (req) => {
    requireRecovery();
    if (req.headers.authorization !== undefined)
      throw new HttpError(
        400,
        'Use the emailed recovery code, not a sign-in token.',
      );
    const { email, code, password } = parseBody(req, v.reset);
    // A fresh server-only Auth client obtains its session exclusively by
    // consuming a code that Supabase verifies for the recovery flow.
    const auth = makeClient().auth;
    const verified = await auth.verifyOtp({
      email,
      token: code,
      type: 'recovery',
    });
    authRateError(verified.error);
    if (
      verified.error ||
      !verified.data.session ||
      verified.data.user?.email?.toLowerCase() !== email
    )
      throw new HttpError(401, 'That recovery code is invalid or expired.');
    const changed = await auth.updateUser({ password });
    if (changed.error)
      await auth.signOut({ scope: 'local' }).catch(() => undefined);
    authRateError(changed.error);
    if (changed.error) {
      throw new HttpError(
        400,
        'Password could not be changed. Request a fresh code and choose another password.',
      );
    }
    await auth.signOut({ scope: 'global' }).catch(() => undefined);
    return { message: 'Password updated.' };
  });

  return protect;
}

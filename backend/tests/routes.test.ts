import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { parseConfig } from '../src/config.js';

const publicConfig = parseConfig({
  SUPABASE_URL: 'https://tracker.invalid',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_test_key',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
});
const uid = '5ed683fe-7300-477e-8d03-833a6b91700a';
const entryId = '766481c6-0ea4-9a7a-4147-a936786d4e56'; // PostgreSQL also accepts seed IDs of any UUID variant.
const profile = {
  id: uid,
  name: 'Synthetic Employee',
  role: 'employee',
  weekly_target_hours: 40,
  avatar_path: null,
};
const user = {
  id: uid,
  email: 'employee@tracker.invalid',
  aud: 'authenticated',
  role: 'authenticated',
  user_metadata: {},
  app_metadata: { role: 'employee' },
};
const json = (data: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const target = (input: RequestInfo | URL) =>
  new URL(
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
  );
const bearer = { authorization: 'Bearer abc.test.jwt' };

test('Fastify rejects malformed input, disallows role injection, and normalizes auth errors', async () => {
  const invoked: string[] = [];
  const app = await createApp(publicConfig, async (input) => {
    const { pathname } = target(input);
    invoked.push(pathname);
    assert.equal(pathname, '/auth/v1/token');
    return json(
      { error_code: 'invalid_credentials', message: 'Wrong login' },
      400,
    );
  });
  try {
    const invalid = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        name: 'Synthetic',
        email: 'synthetic@mail.invalid',
        password: 'long-test-password',
        role: 'admin',
      },
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(invoked.length, 0);
    assert.deepEqual(Object.keys(invalid.json()).sort(), [
      'error',
      'message',
      'statusCode',
    ]);
    const missing = await app.inject({ method: 'GET', url: '/auth/me' });
    assert.equal(missing.statusCode, 401);
    const wrong = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'synthetic@mail.invalid', password: 'wrong-pass' },
    });
    assert.equal(wrong.statusCode, 401);
    const cors = await app.inject({
      method: 'OPTIONS',
      url: '/auth/me',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    assert.equal(cors.statusCode, 204);
    assert.equal(
      cors.headers['access-control-allow-origin'],
      'http://localhost:5173',
    );
  } finally {
    await app.close();
  }
});

test('shift listing requires a bounded date window or one week', async () => {
  const app = await createApp(publicConfig, async () => {
    throw new Error('Validation should reject before contacting Supabase');
  });
  try {
    const noRange = await app.inject({ url: '/shifts/my', headers: bearer });
    assert.equal(noRange.statusCode, 400);
    const broadRange = await app.inject({
      url: '/shifts?from=2025-01-01&to=2026-01-03',
      headers: bearer,
    });
    assert.equal(broadRange.statusCode, 400);
    const missingSupervisorRange = await app.inject({
      url: '/shifts',
      headers: bearer,
    });
    assert.equal(missingSupervisorRange.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('Fastify validates a Supabase JWT, returns public profile, and enforces supervisor boundary', async () => {
  const app = await createApp(publicConfig, async (input, options) => {
    const { pathname } = target(input);
    const token = new Headers(options?.headers).get('authorization');
    assert.equal(token, 'Bearer abc.test.jwt');
    if (pathname === '/auth/v1/user') return json(user);
    if (pathname === '/rest/v1/profiles') return json([profile]);
    throw new Error('Unexpected provider request: ' + pathname);
  });
  try {
    const me = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: bearer,
    });
    assert.equal(me.statusCode, 200, me.body);
    const { avatar_path: _path, ...publicFields } = profile;
    assert.deepEqual(me.json(), { ...publicFields, avatar_url: null });
    assert.equal(me.headers['cache-control'], 'no-store');
    const reports = await app.inject({
      method: 'GET',
      url: '/reports/summary',
      headers: bearer,
    });
    assert.equal(reports.statusCode, 403);
  } finally {
    await app.close();
  }
});

test('Fastify forwards seeded IDs and maps SQL transaction conflicts without exposing provider data', async () => {
  const app = await createApp(publicConfig, async (input, options) => {
    const { pathname } = target(input);
    if (pathname === '/auth/v1/user') return json(user);
    if (pathname === '/rest/v1/profiles') return json([profile]);
    if (pathname === '/rest/v1/rpc/tracker_clock') {
      assert.deepEqual(JSON.parse(String(options?.body)), {
        p_action: 'break_start',
        p_id: entryId,
      });
      return json(
        {
          code: 'PT409',
          message: 'A break is already running',
          hint: 'internal only',
        },
        409,
      );
    }
    throw new Error('Unexpected provider request: ' + pathname);
  });
  try {
    const response = await app.inject({
      method: 'POST',
      url: `/time-entries/${entryId}/breaks`,
      headers: bearer,
    });
    assert.equal(response.statusCode, 409, response.body);
    assert.deepEqual(response.json(), {
      statusCode: 409,
      error: 'Conflict',
      message: 'A break is already running',
    });
  } finally {
    await app.close();
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { parseConfig } from '../src/config.js';
import {
  currentReportWeek,
  reportAddDays,
  reportDayBoundary,
  reportQueryWindows,
} from '../src/reports.js';

const env = {
  SUPABASE_URL: 'https://tracker.invalid',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_test_key',
  LOG_LEVEL: 'silent',
};
const employee = '5ed683fe-7300-477e-8d03-833a6b91700a';
const manager = '5ed683fe-7300-477e-8d03-833a6b91700b';
const bearer = { authorization: 'Bearer synthetic.authorized.session' };
function target(input: RequestInfo | URL) {
  return new URL(
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
  );
}
function json(data: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}
function profile(role: 'employee' | 'manager') {
  const id = role === 'employee' ? employee : manager;
  return {
    id,
    name: 'Fixture',
    avatar_path: null,
    weekly_target_hours: 40,
    role,
  };
}
function providerUser(role: 'employee' | 'manager') {
  return {
    id: profile(role).id,
    email: role + '@tracker.invalid',
    role: 'authenticated',
    app_metadata: { role },
    user_metadata: {},
    aud: 'authenticated',
  };
}
const expiredRange = () =>
  json({ code: 'PGRST103', message: 'Requested range not satisfiable' }, 416);
const authBody = {
  email: 'employee@tracker.invalid',
  code: '123456',
  password: 'fixture password with length',
};

test('recovery is disabled by default; an ordinary session is not accepted in recovery mode', async () => {
  const unreachable: typeof fetch = async () => {
    throw new Error('Unexpected provider call');
  };
  for (const enabled of ['false', 'true']) {
    const app = await createApp(
      parseConfig({ ...env, PASSWORD_RESET_ENABLED: enabled }),
      unreachable,
    );
    try {
      const r = await app.inject({
        method: 'POST',
        url: '/auth/reset-password',
        headers: bearer,
        payload: authBody,
      });
      assert.equal(r.statusCode, enabled === 'true' ? 400 : 503);
      assert.match(
        r.json().message,
        enabled === 'true' ? /emailed recovery code/ : /not configured/,
      );
      if (enabled === 'false') {
        const forgot = await app.inject({
          method: 'POST',
          url: '/auth/forgot-password',
          payload: { email: authBody.email },
        });
        assert.equal(forgot.statusCode, 503);
      }
    } finally {
      await app.close();
    }
  }
});

test('a Supabase recovery code is consumed server-side without returning a session', async () => {
  const calls: string[] = [];
  const app = await createApp(
    parseConfig({ ...env, PASSWORD_RESET_ENABLED: 'true' }),
    async (input, init) => {
      const url = target(input);
      calls.push(url.pathname);
      const u = providerUser('employee');
      if (url.pathname === '/auth/v1/verify') {
        const payload = JSON.parse(String(init?.body));
        assert.equal(payload.type, 'recovery');
        assert.equal(payload.email, authBody.email);
        if (payload.token !== authBody.code)
          return json(
            { error_code: 'otp_expired', message: 'Expired code' },
            403,
          );
        return json({
          access_token: 'fixture-recovery-access',
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'fixture-recovery-refresh',
          user: u,
        });
      }
      if (url.pathname === '/auth/v1/user') {
        assert.equal(init?.method, 'PUT');
        assert.equal(
          new Headers(init?.headers).get('authorization'),
          'Bearer fixture-recovery-access',
        );
        return json(u);
      }
      if (url.pathname === '/auth/v1/logout') {
        assert.equal(url.searchParams.get('scope'), 'global');
        return new Response(null, { status: 204 });
      }
      throw new Error('Unexpected provider call: ' + url.pathname);
    },
  );
  try {
    const invalid = await app.inject({
      method: 'POST',
      url: '/auth/reset-password',
      payload: { ...authBody, code: '123457' },
    });
    assert.equal(invalid.statusCode, 401);
    assert.deepEqual(calls, ['/auth/v1/verify']);
    const changed = await app.inject({
      method: 'POST',
      url: '/auth/reset-password',
      payload: authBody,
    });
    assert.equal(changed.statusCode, 200, changed.body);
    assert.deepEqual(changed.json(), { message: 'Password updated.' });
    assert.deepEqual(calls.slice(1), [
      '/auth/v1/verify',
      '/auth/v1/user',
      '/auth/v1/logout',
    ]);
  } finally {
    await app.close();
  }
});

test('registration does not distinguish new and existing accounts; refresh returns rotated credentials', async () => {
  const app = await createApp(parseConfig(env), async (input, init) => {
    const url = target(input);
    const body = JSON.parse(String(init?.body));
    assert.ok(init?.signal instanceof AbortSignal);
    if (url.pathname === '/auth/v1/signup')
      return body.email.startsWith('existing')
        ? json(
            { error_code: 'user_already_exists', message: 'Existing account' },
            422,
          )
        : json(providerUser('employee'));
    if (url.pathname === '/auth/v1/token') {
      assert.equal(url.searchParams.get('grant_type'), 'refresh_token');
      if (body.refresh_token !== 'fresh-fixture-token')
        return json(
          { error_code: 'refresh_token_not_found', message: 'Invalid refresh' },
          400,
        );
      return json({
        access_token: 'rotated-access',
        token_type: 'bearer',
        expires_in: 3600,
        refresh_token: 'rotated-refresh',
        user: providerUser('employee'),
      });
    }
    throw new Error('Unexpected provider request');
  });
  try {
    const responses = [];
    for (const email of ['new@tracker.invalid', 'existing@tracker.invalid'])
      responses.push(
        await app.inject({
          method: 'POST',
          url: '/auth/register',
          payload: { name: 'Synthetic', email, password: 'valid-password' },
        }),
      );
    assert.deepEqual(
      responses.map((r) => [r.statusCode, r.json()]),
      [201, 201].map((status) => [
        status,
        {
          access_token: null,
          refresh_token: null,
          expires_at: null,
          user: null,
        },
      ]),
    );
    const refreshed = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refresh_token: 'fresh-fixture-token' },
    });
    assert.equal(refreshed.statusCode, 200, refreshed.body);
    assert.equal(refreshed.json().refresh_token, 'rotated-refresh');
    const invalid = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refresh_token: 'invalid-fixture-token' },
    });
    assert.equal(invalid.statusCode, 401);
  } finally {
    await app.close();
  }
});

test('staff and manager pages past the end return an empty page, preserving filtered exact total', async () => {
  const expected = { items: [], page: 11, limit: 20, total: 4 };
  for (const role of ['employee', 'manager'] as const) {
    const app = await createApp(parseConfig(env), async (input, init) => {
      const url = target(input);
      if (url.pathname === '/auth/v1/user') return json(providerUser(role));
      if (url.pathname === '/rest/v1/profiles') return json([profile(role)]);
      assert.equal(url.pathname, '/rest/v1/tracker_entry_view');
      assert.equal(url.searchParams.get('status'), 'eq.approved');
      assert.equal(url.searchParams.get('user_id'), 'eq.' + employee);
      if (init?.method === 'HEAD')
        return new Response(null, {
          status: 200,
          headers: { 'Content-Range': '0-0/4' },
        });
      return expiredRange();
    });
    try {
      const path = role === 'employee' ? '/time-entries/my' : '/time-entries';
      const r = await app.inject({
        url: path + '?page=11&limit=20&status=approved&employee_id=' + employee,
        headers: bearer,
      });
      assert.equal(r.statusCode, 200, r.body);
      assert.deepEqual(r.json(), expected);
    } finally {
      await app.close();
    }
  }
});

test('manager employee and shift full lists safely stop after an exact multiple of 500', async () => {
  const observed: Array<[string, string | null]> = [];
  const app = await createApp(parseConfig(env), async (input) => {
    const url = target(input);
    if (url.pathname === '/auth/v1/user') return json(providerUser('manager'));
    if (url.pathname === '/rest/v1/profiles' && url.searchParams.has('id'))
      return json([profile('manager')]);
    const key = url.pathname.split('/').at(-1);
    assert.ok(key === 'shifts' || key === 'profiles');
    const offset = url.searchParams.get('offset');
    observed.push([key, offset]);
    if (Number(offset) >= 1000) return expiredRange();
    return json(
      Array.from({ length: 500 }, (_, index) =>
        key === 'profiles'
          ? { ...profile('employee'), name: 'Employee ' + index }
          : { id: index },
      ),
    );
  });
  try {
    for (const path of ['/employees', '/shifts?week=2026-12-14']) {
      const response = await app.inject({ url: path, headers: bearer });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().items.length, 1000);
    }
    assert.deepEqual(
      observed,
      ['profiles', 'shifts'].flatMap((key) =>
        [0, 500, 1000].map((n) => [key, String(n)]),
      ),
    );
  } finally {
    await app.close();
  }
});

test('reports read disjoint requested/KPI windows, handle a trailing unavailable page, and replace private latest export', async () => {
  const { monday, sunday } = currentReportWeek();
  const date = '2021-06-01';
  const expected = reportQueryWindows(date, date, monday, sunday);
  const windows: Array<[string | null, string | null]> = [];
  const app = await createApp(parseConfig(env), async (input, init) => {
    const url = target(input);
    if (url.pathname === '/auth/v1/user') return json(providerUser('manager'));
    if (url.pathname === '/rest/v1/profiles') return json([profile('manager')]);
    if (url.pathname === '/rest/v1/time_entries')
      return new Response(null, {
        status: 200,
        headers: { 'Content-Range': '*/0' },
      });
    if (url.pathname === '/rest/v1/tracker_entry_view') {
      const boundaries = url.searchParams.getAll('clock_in');
      if (url.searchParams.get('offset') === '500') return expiredRange();
      windows.push([boundaries[0] ?? null, boundaries[1] ?? null]);
      if (boundaries[0] === 'gte.' + expected[0]?.lower)
        return json(
          Array.from({ length: 500 }, () => ({
            user_id: employee,
            clock_in: '2021-06-01T08:00:00Z',
            clock_out: '2021-06-01T09:00:00Z',
            worked_minutes: 60,
            overtime_minutes: 0,
            late_minutes: 0,
          })),
        );
      return json([]);
    }
    if (
      url.pathname ===
      '/storage/v1/object/tracker-exports/' + manager + '/latest.csv'
    ) {
      assert.equal(new Headers(init?.headers).get('x-upsert'), 'true');
      return json({ Key: 'tracker-exports/' + manager + '/latest.csv' });
    }
    throw new Error('Unexpected provider request: ' + url.pathname);
  });
  try {
    for (const kind of ['summary', 'export']) {
      const r = await app.inject({
        url: `/reports/${kind}?from=${date}&to=${date}&group_by=day`,
        headers: bearer,
      });
      assert.equal(r.statusCode, 200, r.body);
      if (kind === 'summary') assert.equal(r.json().items[0].hours, 500);
      else assert.match(r.body, /2021-06-01,500\.00/);
    }
    assert.deepEqual(
      windows,
      [...expected, ...expected].map((w) => [
        'gte.' + w.lower,
        'lt.' + w.upper,
      ]),
    );
    assert.equal(expected[0]?.upper, reportDayBoundary(reportAddDays(date, 1)));
    assert.equal(reportQueryWindows(monday, sunday, monday, sunday).length, 1);
  } finally {
    await app.close();
  }
});

test('only known reverse-proxy IPs may supply HTTPS protocol; hardening rejects privileged keys', async () => {
  for (const key of [
    'sb_secret_not_a_publishable_key',
    'header.' +
      Buffer.from(JSON.stringify({ role: 'service_role' })).toString(
        'base64url',
      ) +
      '.signature',
  ]) {
    assert.throws(
      () => parseConfig({ ...env, SUPABASE_PUBLISHABLE_KEY: key }),
      /never a privileged key/,
    );
  }
  assert.throws(
    () => parseConfig({ ...env, TRUSTED_PROXY_IPS: '10.0.0.0/8' }),
    /exact reverse-proxy IPs/,
  );
  for (const trusted of [true, false]) {
    const app = await createApp(
      parseConfig({ ...env, TRUSTED_PROXY_IPS: trusted ? '10.0.0.7' : '' }),
    );
    try {
      const r = await app.inject({
        url: '/health',
        remoteAddress: '10.0.0.7',
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '192.0.2.1',
        },
      });
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['x-frame-options'], 'DENY');
      assert.equal(
        r.headers['strict-transport-security'],
        trusted ? 'max-age=31536000' : undefined,
      );
    } finally {
      await app.close();
    }
  }
});

test('attendance write routes preserve database actions and manager correction includes the requested departure', async () => {
  const entry = '766481c6-0ea4-9a7a-4147-a936786d4e56';
  const seen: Record<string, unknown>[] = [];
  const correction = {
    clock_in: '2026-12-17T21:30:00Z',
    clock_out: '2026-12-17T23:00:00Z',
    correction_note: 'Reviewed departure with staff',
  };
  const cases = [
    ['POST', '/time-entries/clock-in', 'clock_in', {}, false],
    ['POST', '/time-entries/clock-out', 'clock_out', {}, false],
    [
      'POST',
      '/time-entries/' + entry + '/breaks',
      'break_start',
      { p_id: entry },
      false,
    ],
    ['PATCH', '/breaks/' + entry + '/end', 'break_end', { p_id: entry }, false],
    [
      'PATCH',
      '/time-entries/' + entry,
      'correct',
      { p_id: entry, p_data: correction },
      true,
    ],
    [
      'PATCH',
      '/time-entries/' + entry + '/approve',
      'approve',
      { p_id: entry },
      true,
    ],
  ] as const;
  for (const [method, url, action, extra, supervisor] of cases) {
    const role = supervisor ? 'manager' : 'employee';
    const app = await createApp(parseConfig(env), async (input, init) => {
      const u = target(input);
      if (u.pathname === '/auth/v1/user') return json(providerUser(role));
      if (u.pathname === '/rest/v1/profiles') return json([profile(role)]);
      if (u.pathname.endsWith('/rpc/tracker_clock')) {
        seen.push(JSON.parse(String(init?.body)));
        return json(entry);
      }
      assert.equal(u.pathname, '/rest/v1/tracker_entry_view');
      assert.equal(u.searchParams.get('id'), 'eq.' + entry);
      return json({
        id: entry,
        clock_out: supervisor ? correction.clock_out : null,
      });
    });
    try {
      const response = await app.inject({
        method,
        url,
        headers: bearer,
        payload: action === 'correct' ? correction : {},
      });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().entry.id, entry);
      assert.deepEqual(seen.at(-1), { p_action: action, ...extra });
    } finally {
      await app.close();
    }
  }
  assert.equal(seen.length, cases.length);
});

test('employee filters keep overnight shifts and optionally include overlapping attendance', async () => {
  const day = '2026-12-18';
  const open = {
    id: '766481c6-0ea4-9a7a-4147-a936786d4e56',
    clock_in: '2026-12-17T20:00:00Z',
    clock_out: null,
  };
  const app = await createApp(parseConfig(env), async (input) => {
    const url = target(input);
    if (url.pathname === '/auth/v1/user') return json(providerUser('employee'));
    if (url.pathname === '/rest/v1/profiles')
      return json([profile('employee')]);
    if (url.pathname === '/rest/v1/break_rules')
      return json([
        { id: 'rule', min_work_minutes: 360, required_break_minutes: 30 },
      ]);
    assert.equal(url.searchParams.get('user_id'), 'eq.' + employee);
    const lower = reportDayBoundary(day);
    const upper = reportDayBoundary(reportAddDays(day, 1));
    if (url.pathname === '/rest/v1/shifts') {
      assert.equal(url.searchParams.get('planned_end'), 'gt.' + lower);
      assert.equal(url.searchParams.get('planned_start'), 'lt.' + upper);
      return json([{ id: 'overnight' }]);
    }
    assert.equal(url.pathname, '/rest/v1/tracker_entry_view');
    if (url.searchParams.get('clock_out') === 'is.null') return json([open]);
    const overlap = url.searchParams.get('or');
    if (overlap) {
      assert.equal(overlap, `(clock_out.gt.${lower},clock_out.is.null)`);
      assert.equal(url.searchParams.get('clock_in'), 'lt.' + upper);
      return json([open], 200, { 'Content-Range': '0-0/1' });
    }
    assert.equal(url.searchParams.getAll('clock_in')[0], 'gte.' + lower);
    return json([], 200, { 'Content-Range': '*/0' });
  });
  try {
    const basic = [
      ['/time-entries/current', { entry: open }],
      [
        '/break-rules',
        {
          items: [
            { id: 'rule', min_work_minutes: 360, required_break_minutes: 30 },
          ],
        },
      ],
      [`/shifts/my?from=${day}&to=${day}`, { items: [{ id: 'overnight' }] }],
      [
        `/time-entries/my?from=${day}&to=${day}`,
        { items: [], total: 0, page: 1, limit: 20 },
      ],
      [
        `/time-entries/my?from=${day}&to=${day}&overlaps=true`,
        { items: [open], total: 1, page: 1, limit: 20 },
      ],
    ] as const;
    for (const [url, expected] of basic) {
      const r = await app.inject({ url, headers: bearer });
      assert.equal(r.statusCode, 200, r.body);
      assert.deepEqual(r.json(), expected);
    }
  } finally {
    await app.close();
  }
});

test('supervisor shift API validates schedule input and forwards create/edit without flattening response', async () => {
  const shiftId = '766481c6-0ea4-9a7a-4147-a936786d4e56';
  const shift = {
    user_id: employee,
    planned_start: '2026-12-17T21:55:00Z',
    planned_end: '2026-12-18T05:55:00Z',
    location: 'Lobby',
  };
  const seen: unknown[] = [];
  const app = await createApp(parseConfig(env), async (input, init) => {
    const url = target(input);
    if (url.pathname === '/auth/v1/user') return json(providerUser('manager'));
    if (url.pathname === '/rest/v1/profiles') return json([profile('manager')]);
    assert.equal(url.pathname, '/rest/v1/rpc/tracker_write_shift');
    const body = JSON.parse(String(init?.body));
    seen.push(body);
    return json({ id: shiftId, ...shift, ...body.p_data });
  });
  try {
    const invalid = await app.inject({
      method: 'POST',
      url: '/shifts',
      headers: bearer,
      payload: { ...shift, planned_end: shift.planned_start },
    });
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual(seen, []);
    const created = await app.inject({
      method: 'POST',
      url: '/shifts',
      headers: bearer,
      payload: shift,
    });
    assert.equal(created.statusCode, 201, created.body);
    const edited = await app.inject({
      method: 'PATCH',
      url: '/shifts/' + shiftId,
      headers: bearer,
      payload: { status: 'cancelled' },
    });
    assert.equal(edited.statusCode, 200, edited.body);
    assert.equal(edited.json().status, 'cancelled');
    assert.deepEqual(seen, [
      { p_id: null, p_data: shift },
      { p_id: shiftId, p_data: { status: 'cancelled' } },
    ]);
  } finally {
    await app.close();
  }
});

test('avatar API validates file signatures and writes only the fixed owner path with overwrite', async () => {
  const calls: string[] = [];
  const path = employee + '/avatar.jpeg';
  const app = await createApp(parseConfig(env), async (input, init) => {
    const url = target(input);
    if (url.pathname === '/auth/v1/user') return json(providerUser('employee'));
    if (url.pathname === '/rest/v1/profiles')
      return json([profile('employee')]);
    calls.push(url.pathname);
    if (url.pathname === '/storage/v1/object/tracker-avatars/' + path) {
      assert.equal(new Headers(init?.headers).get('x-upsert'), 'true');
      return json({ Key: 'tracker-avatars/' + path });
    }
    if (url.pathname.endsWith('/rpc/tracker_set_avatar')) {
      assert.deepEqual(JSON.parse(String(init?.body)), { p_path: path });
      return json(null);
    }
    if (url.pathname === '/storage/v1/object/sign/tracker-avatars/' + path) {
      return json({
        signedURL: '/object/sign/tracker-avatars/' + path + '?token=fixture',
      });
    }
    throw new Error('Unexpected provider request');
  });
  try {
    const bad = await app.inject({
      method: 'PATCH',
      url: '/auth/avatar',
      headers: bearer,
      payload: {
        content_type: 'image/jpeg',
        data_base64: Buffer.alloc(12).toString('base64'),
      },
    });
    assert.equal(bad.statusCode, 400, bad.body);
    assert.deepEqual(calls, []);
    const avatar = Buffer.from([
      255, 216, 255, 224, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const good = await app.inject({
      method: 'PATCH',
      url: '/auth/avatar',
      headers: bearer,
      payload: {
        content_type: 'image/jpeg',
        data_base64: avatar.toString('base64'),
      },
    });
    assert.equal(good.statusCode, 200, good.body);
    assert.ok(good.json().avatar_url.endsWith('/' + path + '?token=fixture'));
    assert.equal(calls.length, 3);
  } finally {
    await app.close();
  }
});

test('a committed clock change does not invite a retry when its follow-up read is rejected', async () => {
  const entryId = '5ed683fe-7300-477e-8d03-833a6b91700c';
  const clockCalls: string[] = [];
  const app = await createApp(parseConfig(env), async (input, init) => {
    const url = target(input);
    if (url.pathname === '/auth/v1/user') return json(providerUser('employee'));
    if (url.pathname === '/rest/v1/profiles')
      return json([profile('employee')]);
    if (url.pathname === '/rest/v1/rpc/tracker_clock') {
      assert.equal(init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_action: 'clock_in',
      });
      clockCalls.push('write');
      return json(entryId);
    }
    if (url.pathname === '/rest/v1/tracker_entry_view') {
      assert.equal(url.searchParams.get('id'), 'eq.' + entryId);
      clockCalls.push('read');
      return json({ code: 'PGRST301', message: 'JWT expired' }, 401);
    }
    throw new Error('Unexpected provider call: ' + url.pathname);
  });
  try {
    const res = await app.inject({
      method: 'POST',
      url: '/time-entries/clock-in',
      headers: bearer,
      payload: {},
    });
    assert.equal(res.statusCode, 502);
    assert.match(res.json().message, /change was saved/i);
    assert.match(res.json().message, /refresh/i);
    assert.deepEqual(clockCalls, ['write', 'read']);
  } finally {
    await app.close();
  }
});

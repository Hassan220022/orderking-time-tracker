import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const required = [
  'SMOKE_API_URL',
  'SMOKE_EMPLOYEE_EMAIL',
  'SMOKE_EMPLOYEE_PASSWORD',
  'SMOKE_ADMIN_EMAIL',
  'SMOKE_ADMIN_PASSWORD',
];
for (const variable of required) {
  assert(
    process.env[variable],
    'Set ' + variable + ' before running this test.',
  );
}
const api = new URL(process.env.SMOKE_API_URL);
assert(
  ['http:', 'https:'].includes(api.protocol) &&
    !api.username &&
    !api.password &&
    !api.search &&
    !api.hash,
  'Use an HTTP(S) API base URL without credentials, query, or hash',
);
const base = api.href.replace(/\/+$/, '');
const mutate = process.env.SMOKE_MUTATE === '1';
const planner = process.env.SMOKE_PLAN_SHIFT === '1';
assert(!planner || mutate, 'SMOKE_PLAN_SHIFT requires SMOKE_MUTATE=1');
const adminRoles = new Set(['admin', 'manager']);

async function request(
  method,
  route,
  { token, body, expect = 200, csv = false } = {},
) {
  const response = await fetch(base + route, {
    method,
    headers: {
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const accepts = Array.isArray(expect) ? expect : [expect];
  const label = method + ' ' + route.split('?')[0];
  assert(
    accepts.includes(response.status),
    label + ': expected ' + accepts + ', got ' + response.status,
  );
  if (response.status === 204) return null;
  if (csv && response.ok) {
    assert(
      /text\/csv|application\/octet-stream/i.test(
        response.headers.get('content-type') ?? '',
      ),
      label + ': response is not CSV',
    );
    const data = await response.text();
    assert(
      /hours/i.test(data) && /late/i.test(data) && /overtime/i.test(data),
      'Missing CSV report columns',
    );
    return data;
  }
  const data = await response.json();
  if (!response.ok) {
    assert.equal(
      data.statusCode,
      response.status,
      label + ': inconsistent error status',
    );
    assert.equal(typeof data.error, 'string', label + ': missing error');
    assert.equal(typeof data.message, 'string', label + ': missing message');
  }
  return data;
}
const get = (route, token, other) => request('GET', route, { token, ...other });
const post = (route, token, body, other) =>
  request('POST', route, { token, body, ...other });
const patch = (route, token, body, other) =>
  request('PATCH', route, { token, body, ...other });
function list(result) {
  assert(Array.isArray(result.items), 'Expected an items array');
  return result.items;
}
function cairoDay(time = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(time);
  return ['year', 'month', 'day']
    .map((kind) => parts.find((part) => part.type === kind).value)
    .join('-');
}
async function login(role) {
  const s = await post('/auth/login', null, {
    email: process.env['SMOKE_' + role + '_EMAIL'],
    password: process.env['SMOKE_' + role + '_PASSWORD'],
  });
  assert.equal(typeof s.access_token, 'string', 'No access token returned');
  const profile = await get('/auth/me', s.access_token);
  return { jwt: s.access_token, profile: profile.profile ?? profile };
}
async function main() {
  await get('/auth/me', null, { expect: 401 });
  const emp = await login('EMPLOYEE');
  const admin = await login('ADMIN');
  assert.equal(emp.profile.role, 'employee');
  assert(
    adminRoles.has(admin.profile.role),
    'Second login is not admin/manager',
  );
  assert.notEqual(
    emp.profile.id,
    admin.profile.id,
    'Use two distinct accounts',
  );
  assert.equal(typeof emp.profile.id, 'string');
  const today = cairoDay();

  const current = await get('/time-entries/current', emp.jwt);
  assert(Object.hasOwn(current, 'entry'));
  const history = await get('/time-entries/my?page=1&limit=20', emp.jwt);
  assert(list(history).every((row) => row.user_id === emp.profile.id));
  assert.equal(history.page, 1);
  assert.equal(typeof history.total, 'number');
  assert(
    list(await get('/shifts/my', emp.jwt)).every(
      (row) => row.user_id === emp.profile.id,
    ),
  );
  await get('/time-entries/my?page=invalid', emp.jwt, { expect: 400 });
  await get('/time-entries', emp.jwt, { expect: 403 });
  await get('/shifts?week=' + today, emp.jwt, { expect: 403 });
  await get('/reports/summary', emp.jwt, { expect: 403 });
  await get('/employees', emp.jwt, { expect: 403 });
  const people = list(await get('/employees', admin.jwt));
  assert(
    people.length >= 5,
    'Expected at least five synthetic seeded employees',
  );
  assert(
    people.some((person) => person.id === emp.profile.id),
    'Synthetic employee absent from admin list',
  );
  assert(
    list(await get('/break-rules', emp.jwt)).some(
      (rule) =>
        rule.min_work_minutes === 360 && rule.required_break_minutes === 30,
    ),
    'Missing default six-hour / 30-minute break rule',
  );
  list(await get('/time-entries?employee_id=' + emp.profile.id, admin.jwt));
  list(
    await get(
      '/shifts?employee_id=' + emp.profile.id + '&week=' + today,
      admin.jwt,
    ),
  );
  const report = await get('/reports/summary?group_by=week', admin.jwt);
  list(report);
  for (const key of [
    'clocked_in_now',
    'hours_this_week',
    'overtime_hours',
    'late_arrivals_today',
  ]) {
    assert.equal(
      typeof report.kpis?.[key],
      'number',
      'Missing numeric report KPI: ' + key,
    );
  }
  console.log(
    'PASS: authentication, role boundaries, employee views, validation, admin lists and report',
  );

  if (!mutate) {
    console.log(
      'SKIPPED: synthetic write-flow (set SMOKE_MUTATE=1 only in the approved QA environment).',
    );
    return;
  }

  assert.equal(
    current.entry,
    null,
    'Use a dedicated idle synthetic employee; no existing entry is touched',
  );
  let entryId;
  let closed = false;
  try {
    const result = await post('/time-entries/clock-in', emp.jwt, undefined, {
      expect: [200, 201],
    });
    const entry = result.entry;
    entryId = entry.id;
    assert.equal(entry.user_id, emp.profile.id);
    assert(Number.isFinite(Date.parse(entry.clock_in)));
    assert.equal(entry.clock_out, null);
    await post('/time-entries/clock-in', emp.jwt, undefined, { expect: 409 });
    const started = (
      await post('/time-entries/' + entryId + '/breaks', emp.jwt, undefined, {
        expect: [200, 201],
      })
    ).entry;
    const running = started.breaks.find((x) => x.end_at === null);
    assert(running, 'Expected an active break after start');
    await post('/time-entries/' + entryId + '/breaks', emp.jwt, undefined, {
      expect: 409,
    });
    await delay(1050);
    const ended = (await patch('/breaks/' + running.id + '/end', emp.jwt))
      .entry;
    assert(
      Number.isFinite(
        Date.parse(ended.breaks.find((x) => x.id === running.id).end_at),
      ),
    );
    const completed = (await post('/time-entries/clock-out', emp.jwt)).entry;
    closed = true;
    assert.equal(completed.id, entryId);
    assert(Number.isFinite(Date.parse(completed.clock_out)));
    assert.equal(completed.status, 'pending');
    const correction = {
      clock_in: completed.clock_in,
      clock_out: completed.clock_out,
      correction_note: 'Synthetic QA handover check',
    };
    await patch('/time-entries/' + entryId, emp.jwt, correction, {
      expect: 403,
    });
    await patch(
      '/time-entries/' + entryId,
      admin.jwt,
      { ...correction, correction_note: '' },
      { expect: 400 },
    );
    await patch('/time-entries/' + entryId, admin.jwt, correction);
    const edited = list(
      await get(
        '/time-entries?employee_id=' + emp.profile.id + '&limit=20',
        admin.jwt,
      ),
    ).find((row) => row.id === entryId);
    assert.equal(edited?.status, 'corrected');
    assert.equal(edited.correction_note, correction.correction_note);
    assert.equal(edited.corrected_by, admin.profile.id);
    await patch('/time-entries/' + entryId + '/approve', admin.jwt);
    const verified = list(
      await get('/time-entries/my?page=1&limit=20', emp.jwt),
    ).find((row) => row.id === entryId);
    assert.equal(
      verified?.status,
      'approved',
      'Employee history did not reflect admin approval',
    );
    await get(
      '/reports/export?group_by=day&from=' + today + '&to=' + today,
      admin.jwt,
      { csv: true },
    );
    console.log(
      'PASS: clock in, break, clock out, correction, approval, employee visibility, and export',
    );
  } finally {
    if (entryId && !closed) {
      try {
        const active = (await get('/time-entries/current', emp.jwt)).entry;
        if (active?.id === entryId)
          await post('/time-entries/clock-out', emp.jwt);
      } catch {
        console.error(
          'Cleanup could not close the synthetic entry; check the test account before rerunning.',
        );
      }
    }
  }
  if (planner) {
    // Far outside the seeded horizon; do not change an existing shift.
    const start = new Date(Date.now() + 32 * 86400_000);
    const end = new Date(start.getTime() + 3600_000);
    const day = cairoDay(start);
    const body = {
      user_id: emp.profile.id,
      planned_start: start.toISOString(),
      planned_end: end.toISOString(),
      location: 'Synthetic QA shift',
    };
    await post('/shifts', emp.jwt, body, { expect: 403 });
    const made = await post('/shifts', admin.jwt, body, { expect: 201 });
    assert.equal(
      typeof made.id,
      'string',
      'Created shift did not return an id',
    );
    try {
      const revised = await patch('/shifts/' + made.id, admin.jwt, {
        location: 'Synthetic QA revised',
      });
      assert.equal(revised.location, 'Synthetic QA revised');
      const planned = list(
        await get('/shifts/my?from=' + day + '&to=' + day, emp.jwt),
      );
      assert(
        planned.some(
          (x) => x.id === made.id && x.location === revised.location,
        ),
        'Employee did not see revised shift',
      );
    } finally {
      const cancelled = await patch('/shifts/' + made.id, admin.jwt, {
        status: 'cancelled',
      });
      assert.equal(cancelled.status, 'cancelled');
    }
    assert(
      !list(await get('/shifts/my?from=' + day + '&to=' + day, emp.jwt)).some(
        (x) => x.id === made.id,
      ),
      'Cancelled shift is still visible to employee',
    );
    console.log(
      'PASS: admin creates, edits and cancels a synthetic shift; employee view reflects updates',
    );
  }
}
main().catch((error) => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});

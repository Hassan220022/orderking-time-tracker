import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { addDays, dayKey, fromCairo, startWeek } from '../src/time';
const today = dayKey(),
  week = startWeek(today);
const account = {
  id: 'staff-1',
  name: 'Nour Admin',
  role: 'admin',
  weekly_target_hours: 40,
};
const entry = {
  id: 'e1',
  user_id: 'worker-1',
  shift_id: 's1',
  clock_in: today + 'T07:05:00Z',
  clock_out: today + 'T16:20:00Z',
  status: 'pending',
  corrected_by: null,
  correction_note: null,
  worked_minutes: 510,
  overtime_minutes: 30,
  late_minutes: 5,
  break_warning: null,
  breaks: [
    {
      id: 'b1',
      time_entry_id: 'e1',
      start_at: today + 'T11:00:00Z',
      end_at: today + 'T11:45:00Z',
    },
  ],
  employee: { id: 'worker-1', name: 'Salma Demo' },
};
const initialShifts = [
  {
    id: 's1',
    user_id: 'worker-1',
    planned_start: today + 'T07:00:00Z',
    planned_end: today + 'T15:00:00Z',
    location: 'Cairo HQ',
    status: 'scheduled',
  },
];
type RequestRecord = {
  method: string;
  path: string;
  body: unknown;
  token?: string;
  query: URLSearchParams;
};
type MockOptions = {
  employeeOnly?: boolean;
  authorize?: (req: RequestRecord) => 401 | 403 | undefined;
  refreshStatus?: 401 | 503;
  paginated?: boolean;
  overnight?: boolean;
  openEntry?: boolean;
  exportDisposition?: string | (() => string | undefined);
  failShiftSave?: string;
  summaryHours?: number;
};
async function mock(page: Page, options: MockOptions | boolean = {}) {
  const {
    employeeOnly,
    authorize,
    refreshStatus,
    paginated,
    overnight,
    openEntry,
    exportDisposition,
    failShiftSave,
    summaryHours,
  } = typeof options === 'boolean' ? { employeeOnly: options } : options;
  let status = 'pending';
  let correctedClockOut: string | null = openEntry ? null : entry.clock_out;
  const shifts = [...initialShifts];
  if (overnight)
    shifts.push({
      id: 's-overnight',
      user_id: 'worker-1',
      planned_start: fromCairo(addDays(week, -1) + 'T23:15'),
      planned_end: fromCairo(week + 'T04:45'),
      location: 'Night Dispatch',
      status: 'scheduled',
    });
  const calls: RequestRecord[] = [];
  await page.route('http://localhost:4000/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname,
      method = req.method();
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-expose-headers': 'Date, Content-Disposition',
    };
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const body = req.postData() ? req.postDataJSON() : null;
    const call = {
      method,
      path,
      body,
      token: req.headers().authorization,
      query: url.searchParams,
    };
    calls.push(call);
    const forbidden = authorize?.(call);
    if (forbidden) {
      await route.fulfill({
        status: forbidden,
        headers,
        json: {
          message:
            forbidden === 403 ? 'Manager access required.' : 'Session expired.',
        },
      });
      return;
    }
    if (path === '/reports/export') {
      const disposition =
        typeof exportDisposition === 'function'
          ? exportDisposition()
          : exportDisposition;
      await route.fulfill({
        headers: disposition
          ? { ...headers, 'content-disposition': disposition }
          : headers,
        contentType: 'text/csv',
        body: 'period,hours\n' + today + ',8.5\n',
      });
      return;
    }
    let json: unknown;
    let responseStatus = 200;
    if (path === '/auth/login')
      json = {
        access_token: 'test-token',
        refresh_token: 'first-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      };
    if (path === '/auth/refresh') {
      await new Promise((resolve) => setTimeout(resolve, 60));
      responseStatus = refreshStatus ?? 200;
      json = refreshStatus
        ? { message: 'Refresh unavailable.' }
        : {
            access_token: 'new-token',
            refresh_token: 'second-refresh',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: account,
          };
    }
    if (path === '/auth/me')
      json = { ...account, role: employeeOnly ? 'employee' : 'admin' };
    if (path === '/employees')
      json = { items: [{ id: 'worker-1', name: 'Salma Demo' }] };
    if (path === '/time-entries') {
      const page = Number(url.searchParams.get('page') ?? 1),
        limit = Number(url.searchParams.get('limit') ?? 12);
      const pendingFilter = url.searchParams.get('status') === 'pending';
      if (url.searchParams.has('open'))
        json = {
          items: [{ ...entry, id: 'open-entry', clock_out: null }],
          total: 1,
          page,
          limit,
        };
      else if (paginated) {
        const first = Array.from({ length: 12 }, (_, i) => ({
          ...entry,
          id: 'prior-' + i,
          employee: { id: 'prior-worker-' + i, name: 'Previous Employee ' + i },
        }));
        const items = [
          ...first,
          ...(!pendingFilter || status === 'pending'
            ? [{ ...entry, status, clock_out: correctedClockOut }]
            : []),
        ];
        json = {
          items: items.slice((page - 1) * limit, page * limit),
          total: items.length,
          page,
          limit,
        };
      } else
        json = {
          items:
            pendingFilter && status !== 'pending'
              ? []
              : [{ ...entry, status, clock_out: correctedClockOut }],
          total: pendingFilter && status !== 'pending' ? 0 : 1,
          page,
          limit,
        };
    }
    if (path === '/time-entries/e1' && method === 'PATCH') {
      status = 'corrected';
      correctedClockOut = body.clock_out;
      json = { entry: { ...entry, status, clock_out: correctedClockOut } };
    }
    if (path === '/time-entries/e1/approve' && method === 'PATCH') {
      status = 'approved';
      json = { entry: { ...entry, status } };
    }
    if (path === '/shifts') {
      if (method === 'POST') {
        if (failShiftSave) {
          await route.fulfill({
            status: 400,
            headers,
            json: { message: failShiftSave },
          });
          return;
        }
        const created = { id: 's2', status: 'scheduled', ...body };
        shifts.push(created);
        json = created;
        responseStatus = 201;
      } else {
        const monday = url.searchParams.get('week') ?? week;
        const windowStart = Date.parse(fromCairo(monday + 'T00:00'));
        const windowEnd = Date.parse(fromCairo(addDays(monday, 7) + 'T00:00'));
        json = {
          items: shifts.filter(
            (s) =>
              Date.parse(s.planned_end) > windowStart &&
              Date.parse(s.planned_start) < windowEnd,
          ),
        };
      }
    }
    if (path === '/shifts/s2' && method === 'PATCH') {
      const shift = shifts.find((x) => x.id === 's2')!;
      Object.assign(shift, body);
      json = shift;
    }
    if (path === '/reports/summary')
      json = {
        items: [
          {
            period: url.searchParams.get('group_by') === 'week' ? week : today,
            hours: summaryHours ?? 8.5,
            overtime_hours: 0.5,
            late_arrivals: 1,
          },
        ],
        kpis: {
          clocked_in_now: 1,
          hours_this_week: summaryHours ?? 8.5,
          overtime_hours: 0.5,
          late_arrivals_today: 1,
        },
      };
    if (!json) {
      await route.fulfill({
        status: 404,
        headers,
        json: { message: 'No fixture for ' + path },
      });
      return;
    }
    await route.fulfill({ status: responseStatus, headers, json });
  });
  return calls;
}
async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('Work email').fill('nour@example.test');
  await page.getByLabel('Password', { exact: true }).fill('Test-password-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('refuses employee sessions', async ({ page }) => {
  await mock(page, true);
  await login(page);
  await expect(page.getByRole('alert')).toContainText(
    'managers and admins only',
  );
  await expect(
    page.getByRole('heading', { name: 'Workforce overview' }),
  ).toHaveCount(0);
});

test('overview, correction and approval, filter, session restore, theme and sign-out', async ({
  page,
}) => {
  const calls = await mock(page);
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'Workforce overview' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'On the clock' }),
  ).toBeVisible();
  await expect(page.getByText('Salma Demo')).toBeVisible();
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await page
    .getByRole('button', { name: 'Correct entry for Salma Demo' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog
    .getByLabel('Correction note')
    .fill('Verified with the shift lead.');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText('Correction saved.')).toBeVisible();
  expect(
    calls.find((c) => c.method === 'PATCH' && c.path === '/time-entries/e1')
      ?.body,
  ).toMatchObject({ correction_note: 'Verified with the shift lead.' });
  await page
    .getByRole('button', { name: 'Approve entry for Salma Demo' })
    .click();
  await dialog
    .getByRole('button', { name: 'Approve entry', exact: true })
    .click();
  await expect(page.getByText('Time entry approved.')).toBeVisible();
  await expect(
    page.getByRole('cell', { name: 'Approved', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Status', exact: true })
    .selectOption('pending');
  await expect(page.getByText('No time entries found')).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Time entries' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your workspace' }),
  ).toBeVisible();
});

test('creates, updates and cancels shifts, then groups and downloads a report at tablet size', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 850 });
  const calls = await mock(page);
  await login(page);
  await page
    .getByRole('button', { name: 'Shifts & reports', exact: true })
    .click();
  await page.getByRole('button', { name: 'New shift' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('combobox', { name: 'Employee', exact: true })
    .selectOption('worker-1');
  await dialog.getByLabel('Planned start').fill(today + 'T17:30');
  await dialog.getByLabel('Planned end').fill(today + 'T19:30');
  await dialog.getByLabel('Location').fill('Branch 2');
  await dialog.getByRole('button', { name: 'Create shift' }).click();
  await page
    .getByRole('button', { name: /Edit shift for Salma Demo/ })
    .filter({ hasText: 'Branch 2' })
    .click();
  await dialog.getByLabel('Location').fill('Cairo East');
  await dialog.getByRole('button', { name: 'Save shift' }).click();
  await page
    .getByRole('button', { name: /Edit shift for Salma Demo/ })
    .filter({ hasText: 'Cairo East' })
    .click();
  await dialog.getByRole('button', { name: 'Cancel shift' }).click();
  await dialog.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByText('Shift cancelled.')).toBeVisible();
  expect(
    calls.find(
      (c) =>
        c.path === '/shifts/s2' &&
        typeof c.body === 'object' &&
        c.body &&
        'status' in c.body,
    )?.body,
  ).toEqual({ status: 'cancelled' });
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('combobox', { name: 'Group by' }).selectOption('month');
  await expect(page.getByRole('table')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^time-tracker-.*\.csv$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    900,
  );
});

test('rotates the token once for concurrent protected reads and persists the rotated session', async ({
  page,
}) => {
  const calls = await mock(page, {
    authorize: ({ path, token }) =>
      token === 'Bearer test-token' &&
      ['/reports/summary', '/time-entries', '/employees'].includes(path)
        ? 401
        : undefined,
  });
  await login(page);
  await expect(page.getByText('Salma Demo')).toBeVisible();
  await expect
    .poll(() => calls.filter((x) => x.path === '/auth/refresh').length)
    .toBe(1);
  expect(calls.find((x) => x.path === '/auth/refresh')?.body).toEqual({
    refresh_token: 'first-refresh',
  });
  expect(calls.find((x) => x.path === '/auth/refresh')?.token).toBeUndefined();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Workforce overview' }),
  ).toBeVisible();
  expect(calls.filter((x) => x.path === '/auth/me').at(-1)?.token).toBe(
    'Bearer new-token',
  );
});

test('resumes an expired correction without losing its typed note or sending a duplicate successful write', async ({
  page,
}) => {
  const calls = await mock(page, {
    authorize: ({ path, token }) =>
      path === '/time-entries/e1' && token === 'Bearer test-token'
        ? 401
        : undefined,
  });
  await login(page);
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await page
    .getByRole('button', { name: 'Correct entry for Salma Demo' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Correction note').fill('Keep the in-progress edit.');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText('Correction saved.')).toBeVisible();
  const attempts = calls.filter((x) => x.path === '/time-entries/e1');
  expect(attempts.map((x) => x.token)).toEqual([
    'Bearer test-token',
    'Bearer new-token',
  ]);
  expect(attempts[0]?.body).toEqual(attempts[1]?.body);
  expect(attempts[1]?.body).toMatchObject({
    correction_note: 'Keep the in-progress edit.',
  });
});

test('invalid refresh signs out on mutation and does not replay it', async ({
  page,
}) => {
  const calls = await mock(page, {
    refreshStatus: 401,
    authorize: ({ path }) =>
      path === '/time-entries/e1/approve' ? 401 : undefined,
  });
  await login(page);
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await page
    .getByRole('button', { name: 'Approve entry for Salma Demo' })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Approve entry', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('session expired');
  expect(
    calls.filter((x) => x.path === '/time-entries/e1/approve'),
  ).toHaveLength(1);
});

test('a temporary refresh failure keeps the correction form and typed work open', async ({
  page,
}) => {
  const calls = await mock(page, {
    refreshStatus: 503,
    authorize: ({ path }) => (path === '/time-entries/e1' ? 401 : undefined),
  });
  await login(page);
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await page
    .getByRole('button', { name: 'Correct entry for Salma Demo' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('Correction note')
    .fill('Retain note during temporary failure.');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Refresh unavailable');
  await expect(page.locator('.toast-error')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(dialog.getByLabel('Correction note')).toHaveValue(
    'Retain note during temporary failure.',
  );
  expect(calls.filter((x) => x.path === '/time-entries/e1')).toHaveLength(1);
});

test('403 during CSV export clears manager session without attempting refresh', async ({
  page,
}) => {
  const calls = await mock(page, {
    authorize: ({ path }) => (path === '/reports/export' ? 403 : undefined),
  });
  await login(page);
  await page
    .getByRole('button', { name: 'Shifts & reports', exact: true })
    .click();
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'manager or admin access changed',
  );
  expect(calls.filter((x) => x.path === '/auth/refresh')).toHaveLength(0);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem('orderking-dashboard-session'),
    ),
  ).toBeNull();
});

test('403 on a protected query does not leave a revoked workspace visible', async ({
  page,
}) => {
  await mock(page, {
    authorize: ({ path }) => (path === '/employees' ? 403 : undefined),
  });
  await login(page);
  await expect(page.getByRole('alert')).toContainText(
    'manager or admin access changed',
  );
  await expect(
    page.getByRole('heading', { name: 'Workforce overview' }),
  ).toHaveCount(0);
});

test('planner displays an overnight shift started in the prior week', async ({
  page,
}) => {
  await mock(page, { overnight: true });
  await login(page);
  await page
    .getByRole('button', { name: 'Shifts & reports', exact: true })
    .click();
  const shift = page
    .getByRole('button', { name: /Edit shift for Salma Demo/ })
    .filter({ hasText: 'Night Dispatch' });
  await expect(shift).toHaveText(/Continues to 04:45/);
  await shift.click();
  await expect(
    page.getByRole('dialog').getByLabel('Planned start'),
  ).toHaveValue(addDays(week, -1) + 'T23:15');
});

test('approval on a newly empty page returns to the last valid page', async ({
  page,
}) => {
  await mock(page, { paginated: true });
  await login(page);
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await page
    .getByRole('combobox', { name: 'Status', exact: true })
    .selectOption('pending');
  await page.getByRole('button', { name: 'Next page' }).click();
  await page
    .getByRole('button', { name: 'Approve entry for Salma Demo' })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Approve entry', exact: true })
    .click();
  await expect(
    page.getByText('Previous Employee 0', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('1–12 of 12')).toBeVisible();
});

test('CSV export preserves the report and labels weekly rows', async ({
  page,
}) => {
  const calls = await mock(page);
  await login(page);
  await page
    .getByRole('button', { name: 'Shifts & reports', exact: true })
    .click();
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('combobox', { name: 'Group by' }).selectOption('week');
  await expect(page.getByText(/Week of /)).toBeVisible();
  const count = calls.filter((x) => x.path === '/reports/summary').length;
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  await expect(page.getByText('Report exported as CSV.')).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  expect(calls.filter((x) => x.path === '/reports/summary')).toHaveLength(
    count,
  );
});

test('storage restrictions do not block sign-in or the theme switch', async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const name of ['sessionStorage', 'localStorage'])
      Object.defineProperty(window, name, {
        get() {
          throw new DOMException('Blocked', 'SecurityError');
        },
      });
  });
  await mock(page);
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'Workforce overview' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.metric-icon.mint')).toHaveCSS(
    'background-color',
    'rgb(32, 61, 49)',
  );
});

type Watch = { socket: WebSocketRoute; joinRef: string; topic: string };
type AuthUpdate = { topic: string; token: unknown };
async function realtimeFixture(page: Page, fail = false) {
  const joins: Watch[] = [];
  const authUpdates: AuthUpdate[] = [];
  const leaves: string[] = [];
  await page.routeWebSocket(
    'ws://127.0.0.1:4188/realtime/v1/websocket**',
    (socket) => {
      socket.onMessage((frame) => {
        if (typeof frame !== 'string') return;
        const [joinRef, ref, topic, event, payload] = JSON.parse(frame) as [
          string,
          string,
          string,
          string,
          Record<string, unknown> | undefined,
        ];
        if (event === 'phx_join') joins.push({ socket, joinRef, topic });
        if (event === 'phx_leave') leaves.push(topic);
        if (event === 'access_token')
          authUpdates.push({ topic, token: payload?.access_token });
        if (
          event === 'phx_join' ||
          event === 'heartbeat' ||
          event === 'phx_leave'
        ) {
          const rejected = fail && event === 'phx_join';
          socket.send(
            JSON.stringify([
              joinRef,
              ref,
              topic,
              'phx_reply',
              {
                status: rejected ? 'error' : 'ok',
                response: rejected
                  ? { reason: 'Fixture unavailable' }
                  : event === 'phx_join'
                    ? {
                        postgres_changes: [
                          {
                            id: 1,
                            event: '*',
                            schema: 'public',
                            table: 'time_entries',
                          },
                          {
                            id: 2,
                            event: '*',
                            schema: 'public',
                            table: 'breaks',
                          },
                        ],
                      }
                    : {},
              },
            ]),
          );
        }
      });
    },
  );
  return { joins, authUpdates, leaves };
}

test('Realtime refreshes on change, skips polling while live, and uses distinct topics on revisit', async ({
  page,
}) => {
  await page.clock.install();
  const calls = await mock(page);
  const { joins } = await realtimeFixture(page);
  const summaries = () =>
    calls.filter((x) => x.path === '/reports/summary').length;
  await login(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  // Subscribe performs one catch-up request; wait for it to finish before asserting.
  await page.clock.runFor(300);
  await expect.poll(summaries).toBeGreaterThanOrEqual(2);
  // Drain initial requests and the async socket join/debounce after the clock is advanced.
  await page.clock.runFor(1_000);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await page.clock.runFor(2_000);
  const before = summaries();
  await page.clock.runFor(61_000);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  expect(summaries()).toBe(before);
  const channel = joins.at(-1)!;
  channel.socket.send(
    JSON.stringify([
      channel.joinRef,
      null,
      channel.topic,
      'postgres_changes',
      {
        ids: [1],
        data: {
          schema: 'public',
          table: 'time_entries',
          type: 'INSERT',
          record: { id: 'another-fixture' },
          columns: [],
        },
      },
    ]),
  );
  await page.clock.runFor(300);
  await expect.poll(summaries).toBeGreaterThan(before);
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await expect
    .poll(() => new Set(joins.map((x) => x.topic)).size)
    .toBeGreaterThanOrEqual(2);
});

test('Realtime channel errors enable the visible overview polling fallback', async ({
  page,
}) => {
  await page.clock.install();
  const calls = await mock(page);
  await realtimeFixture(page, true);
  const summaries = () =>
    calls.filter((x) => x.path === '/reports/summary').length;
  await login(page);
  await expect(page.getByText('Auto-refresh', { exact: true })).toBeVisible();
  await expect.poll(summaries).toBeGreaterThan(0);
  const before = summaries();
  await page.clock.runFor(61_000);
  await expect.poll(summaries).toBeGreaterThan(before);
});

test('manager can correct an unclosed entry but cannot approve it before the correction', async ({
  page,
}) => {
  const calls = await mock(page, { openEntry: true });
  await login(page);
  await page.getByRole('button', { name: 'Time entries', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Approve entry for Salma Demo' }),
  ).toBeDisabled();
  await page
    .getByRole('button', { name: 'Correct entry for Salma Demo' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Clock-out (Cairo)').fill(today + 'T19:00');
  await dialog
    .getByLabel('Correction note')
    .fill('Employee forgot to end the shift.');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText('Correction saved.')).toBeVisible();
  expect(calls.find((x) => x.path === '/time-entries/e1')?.body).toMatchObject({
    clock_out: fromCairo(today + 'T19:00'),
    correction_note: 'Employee forgot to end the shift.',
  });
  await expect(
    page.getByRole('button', { name: 'Approve entry for Salma Demo' }),
  ).toBeEnabled();
});

test('CSV export honors Content-Disposition filename and RFC 5987 filename*, falling back when blank', async ({
  page,
}) => {
  const dispositions: (string | undefined)[] = [
    'attachment; filename="attendance-2026-q2.csv"',
    'attachment; filename="fallback.csv"; filename*=UTF-8\'\'cairo%20weekly%20report.csv',
    'attachment; filename="   "',
    undefined,
  ];
  await mock(page, {
    exportDisposition: () => dispositions.shift(),
  });
  await login(page);
  await page
    .getByRole('button', { name: 'Shifts & reports', exact: true })
    .click();
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(page.getByRole('table')).toBeVisible();

  const exportButton = page.getByRole('button', {
    name: 'Export CSV',
    exact: true,
  });
  const [quoted] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);
  expect(quoted.suggestedFilename()).toBe('attendance-2026-q2.csv');

  const [rfc5987] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);
  expect(rfc5987.suggestedFilename()).toBe('cairo weekly report.csv');

  const fallbackName = `time-tracker-${week}-to-${addDays(week, 6)}.csv`;
  const [blank] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);
  expect(blank.suggestedFilename()).toBe(fallbackName);

  const [absent] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);
  expect(absent.suggestedFilename()).toBe(fallbackName);
});

test('Realtime updates auth on token rotation without resubscribing the channel', async ({
  page,
}) => {
  let expireOldToken = false;
  const calls = await mock(page, {
    authorize: ({ path, token }) =>
      expireOldToken &&
      path === '/reports/summary' &&
      token === 'Bearer test-token'
        ? 401
        : undefined,
  });
  const { joins, authUpdates, leaves } = await realtimeFixture(page);
  await login(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await expect
    .poll(() => calls.filter((x) => x.path === '/reports/summary').length)
    .toBeGreaterThanOrEqual(2);

  const joinsBefore = joins.length;
  const leavesBefore = leaves.length;
  const channel = joins.at(-1)!;
  expireOldToken = true;

  channel.socket.send(
    JSON.stringify([
      channel.joinRef,
      null,
      channel.topic,
      'postgres_changes',
      {
        ids: [1],
        data: {
          schema: 'public',
          table: 'time_entries',
          type: 'UPDATE',
          record: { id: 'e1' },
          columns: [],
        },
      },
    ]),
  );

  await expect
    .poll(() => calls.filter((x) => x.path === '/auth/refresh').length)
    .toBe(1);
  await expect
    .poll(() =>
      authUpdates.some(
        (u) => u.topic === channel.topic && u.token === 'new-token',
      ),
    )
    .toBe(true);
  expect(joins).toHaveLength(joinsBefore);
  expect(leaves).toHaveLength(leavesBefore);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
});

test('planner save errors stay inline without a duplicate toast and chart aria-labels round hours', async ({
  page,
}) => {
  await mock(page, {
    failShiftSave: 'Shift overlaps an existing assignment.',
    summaryHours: 8.3333333333,
  });
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'Workforce overview' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('list', { name: 'Total recorded hours by day' })
      .getByRole('listitem', { name: /: 8\.3 hours$/ }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: 'Shifts & reports', exact: true })
    .click();
  await page.getByRole('button', { name: 'New shift' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('combobox', { name: 'Employee', exact: true })
    .selectOption('worker-1');
  await dialog.getByLabel('Planned start').fill(today + 'T17:30');
  await dialog.getByLabel('Planned end').fill(today + 'T19:30');
  await dialog.getByLabel('Location').fill('Branch 2');
  await dialog.getByRole('button', { name: 'Create shift' }).click();

  await expect(dialog.getByRole('alert')).toContainText(
    'Shift overlaps an existing assignment.',
  );
  await expect(page.locator('.toast-error')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(1);
});

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('../../dashboard/node_modules/playwright');
// Export first with EXPO_PUBLIC_API_URL=http://127.0.0.1:4198 npm run export:web.
const dist = path.resolve(
  process.env.MOBILE_WEB_DIST ?? path.join(__dirname, '../dist'),
);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
if (!fs.existsSync(path.join(dist, 'index.html')))
  throw new Error(
    'Export the Expo web bundle before running the browser smoke test.',
  );
const profiles = {
  id: 'employee-1',
  name: 'Test Staff',
  role: 'employee',
  weekly_target_hours: 40,
};
const calls = [];
const breaks = [];
let current = null;
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const old = {
  access_token: 'mobile-fixture-old',
  refresh_token: 'mobile-fixture-refresh',
  expires_at,
};
const fresh = {
  access_token: 'mobile-fixture-new',
  refresh_token: 'mobile-fixture-refresh-2',
  expires_at,
};
const start = Date.now();
const session = {
  id: 'session-1',
  user_id: profiles.id,
  shift_id: null,
  clock_in: new Date(start - 90_000).toISOString(),
  clock_out: null,
  status: 'pending',
  corrected_by: null,
  correction_note: null,
  breaks,
  worked_minutes: 1,
  overtime_minutes: 0,
  late_minutes: 0,
  break_warning: false,
};
const shift = {
  id: 'shift-1',
  user_id: profiles.id,
  planned_start: new Date(start - 3600_000).toISOString(),
  planned_end: new Date(start + 7200_000).toISOString(),
  location: 'Training Site',
  status: 'scheduled',
};

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://local').pathname;
  const method = req.method;
  if (
    pathname === '/' ||
    pathname.startsWith('/_expo/') ||
    pathname.startsWith('/assets/')
  ) {
    const file = path.resolve(
      dist,
      pathname === '/' ? 'index.html' : '.' + decodeURIComponent(pathname),
    );
    const exists =
      file.startsWith(dist + path.sep) &&
      fs.existsSync(file) &&
      fs.statSync(file).isFile();
    res.writeHead(exists ? 200 : 404, {
      'Content-Type': file.endsWith('.js')
        ? 'application/javascript'
        : file.endsWith('.html')
          ? 'text/html'
          : file.endsWith('.ttf')
            ? 'font/ttf'
            : 'application/octet-stream',
    });
    res.end(exists ? fs.readFileSync(file) : 'Not found');
    return;
  }
  let body = [];
  for await (const part of req) body.push(part);
  body = body.length ? JSON.parse(Buffer.concat(body)) : undefined;
  const token = req.headers.authorization;
  calls.push({
    pathname,
    method,
    token,
    body,
    query: new URL(req.url, 'http://local').search,
  });
  function send(value, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  }
  if (pathname === '/auth/login') return send(old);
  if (pathname === '/auth/refresh') return send(fresh);
  if (
    pathname === '/auth/forgot-password' ||
    pathname === '/auth/reset-password'
  )
    return send({ ok: true });
  if (pathname === '/auth/me' && token === 'Bearer ' + old.access_token)
    return send({ message: 'not authorized' }, 401);
  if (token !== 'Bearer ' + fresh.access_token)
    return send({ message: 'not authorized' }, 401);
  if (pathname === '/auth/me') return send(profiles);
  if (pathname === '/time-entries/current') return send({ entry: current });
  if (pathname === '/break-rules')
    return send({
      items: [
        { id: 'rule-1', min_work_minutes: 360, required_break_minutes: 30 },
      ],
    });
  if (pathname === '/shifts/my') return send({ items: [shift] });
  if (pathname === '/time-entries/my')
    return send({
      items: current ? [current] : [],
      page: 1,
      limit: 10,
      total: current ? 1 : 0,
    });
  if (pathname === '/time-entries/clock-in') {
    current = { ...session };
    return send({ entry: current });
  }
  if (pathname === '/time-entries/session-1/breaks') {
    breaks.push({
      id: 'break-1',
      time_entry_id: session.id,
      start_at: new Date().toISOString(),
      end_at: null,
    });
    return send({ entry: current });
  }
  if (pathname === '/breaks/break-1/end') {
    breaks[0].end_at = new Date().toISOString();
    return send({ entry: current });
  }
  if (pathname === '/time-entries/clock-out') {
    const entry = { ...current, clock_out: new Date().toISOString() };
    current = null;
    return send({ entry });
  }
  return send({ message: 'not found' }, 404);
});

(async () => {
  await new Promise((resolve) => server.listen(4198, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({
    viewport: { width: 420, height: 850 },
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('browser error:', e.message));
  try {
    await page.goto('http://127.0.0.1:4198');
    await page.getByText('Forgot password?', { exact: true }).click();
    await page.getByTestId('auth-email').fill('fixture@example.test');
    await page.getByTestId('auth-submit').click();
    await page.getByTestId('auth-reset-code').fill('145678');
    await page.getByTestId('auth-password').fill('fixture-password');
    await page.getByTestId('auth-submit').click();
    await page
      .getByText('Password saved. Sign in with your new password.')
      .waitFor();
    assert.deepEqual(
      calls.find((c) => c.pathname === '/auth/reset-password').body,
      {
        email: 'fixture@example.test',
        code: '145678',
        password: 'fixture-password',
      },
    );
    assert.equal(
      calls.find((c) => c.pathname === '/auth/reset-password').token,
      undefined,
    );
    await page.getByTestId('auth-password').fill('fixture-password');
    await page.getByTestId('auth-submit').click();
    const clock = page.getByTestId('clock-toggle');
    await clock.getByText('Clock in', { exact: true }).waitFor();
    await clock.click();
    await clock.getByText('Clock out', { exact: true }).waitFor();
    const breaksButton = page.getByTestId('break-toggle');
    await breaksButton.getByText('Start break', { exact: true }).waitFor();
    await breaksButton.click();
    await breaksButton.getByText('End break', { exact: true }).waitFor();
    await breaksButton.click();
    await breaksButton.getByText('Start break', { exact: true }).waitFor();
    await page.getByTestId('tab-shifts').click();
    await page
      .getByText('Training Site', { exact: true })
      .filter({ visible: true })
      .waitFor();
    await page
      .getByRole('button', { name: 'Previous week', exact: true })
      .click();
    await page
      .getByText('Training Site', { exact: true })
      .filter({ visible: true })
      .waitFor();
    const dateHead = await page.getByText(/^Week of /).textContent();
    await page.getByTestId('tab-history').click();
    await page.getByText('Time history', { exact: true }).waitFor();
    await context.setOffline(true);
    await page.getByText(/You.re offline/).waitFor();
    await page.getByTestId('tab-shifts').click();
    assert.equal(await page.getByText(/^Week of /).textContent(), dateHead);
    await page
      .getByText('Training Site', { exact: true })
      .filter({ visible: true })
      .waitFor();
    await context.setOffline(false);
    await page.getByText(/You.re offline/).waitFor({ state: 'hidden' });
    await page.getByTestId('tab-clock').click();
    await clock.click();
    await page.getByText('Keep working', { exact: true }).waitFor();
    await page.getByText('Keep working', { exact: true }).click();
    assert.equal(
      calls.filter((c) => c.pathname === '/time-entries/clock-out').length,
      0,
    );
    await clock.click();
    await page.getByText('Confirm clock out', { exact: true }).click();
    await clock.getByText('Clock in', { exact: true }).waitFor();
    assert.equal(
      calls.filter((c) => c.pathname === '/time-entries/clock-out').length,
      1,
    );
    assert.equal(calls.filter((c) => c.pathname === '/auth/refresh').length, 1);
    assert.ok(
      calls.some(
        (c) =>
          c.pathname === '/time-entries/my' &&
          c.query.includes('overlaps=true'),
      ),
    );
    await page.getByTestId('tab-profile').click();
    const tabbar = page.getByTestId('tab-bar');
    const material = () =>
      tabbar.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          backdrop: style.backdropFilter,
        };
      });
    await page.getByRole('button', { name: 'Light', exact: true }).click();
    assert.deepEqual(await material(), {
      background: 'rgb(255, 255, 255)',
      backdrop: 'none',
    });
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    assert.deepEqual(await material(), {
      background: 'rgb(29, 42, 36)',
      backdrop: 'none',
    });
    assert.equal(await page.getByTestId('tab-bar-glass').count(), 0);
    await page.setViewportSize({ width: 320, height: 720 });
    const navBounds = await tabbar.boundingBox();
    assert.ok(
      navBounds && navBounds.x >= 0 && navBounds.x + navBounds.width <= 320,
    );
    for (const title of ['Clock', 'Shifts', 'History', 'Profile']) {
      const item = tabbar.getByRole('tab', { name: title, exact: true });
      const bounds = await item.boundingBox();
      assert.ok(
        bounds &&
          bounds.height >= 44 &&
          bounds.x >= 0 &&
          bounds.x + bounds.width <= 320,
      );
    }
    assert.equal(
      await tabbar
        .getByRole('tab', { name: 'Profile', exact: true })
        .getAttribute('aria-selected'),
      'true',
    );
    await page.setViewportSize({ width: 420, height: 850 });
    await page.getByTestId('auth-sign-out').click();
    await page.getByTestId('confirm-sign-out').click();
    await page.getByText('Welcome back.', { exact: true }).waitFor();
    console.log(
      'PASS: email code, automatic refresh, clock/break/out, cached offline tab state, opaque light/dark navigation at narrow widths, confirm signout',
    );
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => {
  console.error(error);
  server.close();
  process.exitCode = 1;
});

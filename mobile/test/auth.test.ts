import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accessRefreshDelay,
  AuthCoordinator,
  parseSession,
  type Session,
} from '../src/auth-shared';
import { ApiError, api, setApiSession } from '../src/api';

const first: Session = {
  access_token: 'test-access-1',
  refresh_token: 'test-refresh-1',
  expires_at: 2000,
};
const rotated: Session = {
  access_token: 'test-access-2',
  refresh_token: 'test-refresh-2',
  expires_at: 6000,
};

test('session parsing requires both tokens and a finite expiry but does not trust device-time comparison', () => {
  assert.equal(parseSession({ ...first, refresh_token: null }), null);
  assert.equal(parseSession({ ...first, expires_at: Infinity }), null);
  assert.deepEqual(parseSession(first), first);
  assert.equal(accessRefreshDelay(2000, 1_920_000), 20_000);
  assert.equal(accessRefreshDelay(2000, 2_001_000), 0);
});

test('concurrent refreshes use one provider call and an old access token resolves to the rotation', async () => {
  const coordinator = new AuthCoordinator();
  const calls: string[] = [];
  const updates: Session[] = [];
  coordinator.setSession(first, (next) => updates.push(next));
  const request = async (token: string) => {
    calls.push(token);
    return rotated;
  };
  assert.deepEqual(
    await Promise.all([
      coordinator.refresh(first.access_token, request),
      coordinator.refresh(first.access_token, request),
    ]),
    [rotated, rotated],
  );
  assert.deepEqual(
    await coordinator.refresh(first.access_token, request),
    rotated,
  );
  assert.deepEqual(calls, [first.refresh_token]);
  assert.deepEqual(updates, [rotated]);
});

test('a late refresh cannot reinstate a signed-out account or overwrite the next account', async () => {
  const coordinator = new AuthCoordinator();
  const updates: Session[] = [];
  coordinator.setSession(first, (next) => updates.push(next));
  let resolve!: (session: Session) => void;
  const pending = coordinator.refresh(
    first.access_token,
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const secondAccount = {
    ...first,
    access_token: 'new-user-access',
    refresh_token: 'new-user-refresh',
  };
  coordinator.setSession(secondAccount);
  resolve(rotated);
  assert.equal(await pending, null);
  assert.equal(coordinator.current(first.access_token), null);
  assert.deepEqual(
    coordinator.current(secondAccount.access_token),
    secondAccount,
  );
  assert.deepEqual(updates, []);
});

test('protected requests retry after a real 401 exactly once; they never retry a disconnected clock mutation', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://tracker.test';
  const previous = globalThis.fetch;
  const calls: string[] = [];
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  setApiSession({ ...first, expires_at: expiry });
  try {
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const token = headers.get('Authorization');
      calls.push(url + ' ' + token);
      if (url.endsWith('/auth/refresh')) {
        assert.equal(token, null);
        assert.deepEqual(JSON.parse(String(init?.body)), {
          refresh_token: first.refresh_token,
        });
        return Response.json({ ...rotated, expires_at: expiry });
      }
      if (token === 'Bearer ' + first.access_token)
        return Response.json({ message: 'Expired' }, { status: 401 });
      if (url.endsWith('/time-entries/clock-out'))
        throw new TypeError('offline');
      return Response.json({ entry: null });
    };
    assert.deepEqual(
      await api('/time-entries/current', { token: first.access_token }),
      { entry: null },
    );
    await assert.rejects(
      api('/time-entries/clock-out', {
        token: rotated.access_token,
        method: 'POST',
      }),
      (error: unknown) => error instanceof ApiError && error.status === 0,
    );
    assert.deepEqual(
      calls.map((call) => call.replace('https://tracker.test', '')),
      [
        '/time-entries/current Bearer test-access-1',
        '/auth/refresh null',
        '/time-entries/current Bearer test-access-2',
        '/time-entries/clock-out Bearer test-access-2',
      ],
    );
  } finally {
    globalThis.fetch = previous;
    setApiSession(null);
  }
});

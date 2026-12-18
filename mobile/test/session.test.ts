import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionStore,
  decodeStoredSession,
  legacySessionKey,
  sessionKey,
  type SessionStorage,
} from '../src/session-store';

const session = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_at: 2000,
};
const options = { keychainAccessible: 6 };

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const calls: string[] = [];
  let failNextSet = false;
  const storage: SessionStorage<typeof options> = {
    async getItem(key, passed) {
      assert.deepEqual(passed, options);
      calls.push(`get:${key}`);
      return items.get(key) ?? null;
    },
    async setItem(key, value, passed) {
      assert.deepEqual(passed, options);
      calls.push(`set:${key}`);
      if (failNextSet) {
        failNextSet = false;
        throw new Error('keychain unavailable');
      }
      items.set(key, value);
    },
    async deleteItem(key, passed) {
      assert.deepEqual(passed, options);
      calls.push(`delete:${key}`);
      items.delete(key);
    },
  };
  return {
    storage,
    items,
    calls,
    failNextSet() {
      failNextSet = true;
    },
  };
}

test('stored sessions are parsed strictly and corrupt data is treated as signed out', () => {
  assert.equal(decodeStoredSession(null), null);
  assert.equal(decodeStoredSession('not json'), null);
  assert.deepEqual(
    decodeStoredSession(JSON.stringify({ ...session })),
    session,
  );
  assert.equal(
    decodeStoredSession(JSON.stringify({ ...session, refresh_token: null })),
    null,
  );
});

test('sessions persist under the current key and remove the legacy token copy', async () => {
  const memory = memoryStorage({ [legacySessionKey]: 'old-token' });
  const store = createSessionStore(memory.storage, options);
  await store.store(session);
  assert.deepEqual(JSON.parse(memory.items.get(sessionKey) ?? 'null'), session);
  assert.equal(memory.items.has(legacySessionKey), false);
  assert.deepEqual(await store.read(), session);
  await store.store(null);
  assert.equal(memory.items.has(sessionKey), false);
  assert.equal(await store.read(), null);
});

test('a missing saved session clears the legacy key and returns signed out', async () => {
  const memory = memoryStorage({ [legacySessionKey]: 'old-token' });
  const store = createSessionStore(memory.storage, options);
  assert.equal(await store.read(), null);
  assert.equal(memory.items.has(legacySessionKey), false);
  assert.deepEqual(memory.calls, [
    `get:${sessionKey}`,
    `delete:${legacySessionKey}`,
  ]);
});

test('writes run in order and a failed write does not block later writes', async () => {
  const memory = memoryStorage();
  const store = createSessionStore(memory.storage, options);
  memory.failNextSet();
  const failed = store.store(session);
  const rotated = store.store({ ...session, access_token: 'access-2' });
  await assert.rejects(failed, /keychain unavailable/);
  await rotated;
  assert.deepEqual(await store.read(), {
    ...session,
    access_token: 'access-2',
  });
  assert.deepEqual(
    memory.calls.filter((call) => call.startsWith('set:')),
    [`set:${sessionKey}`, `set:${sessionKey}`],
  );
});

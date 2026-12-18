import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/api';
import {
  cacheLimit,
  isInitialLoad,
  loadFailureMessage,
  offlineMessage,
  recordLoaded,
} from '../src/load-state';

test('the load cache keeps recently used keys and evicts the oldest beyond its limit', () => {
  const cache = new Map<string, number>();
  for (let index = 0; index < cacheLimit; index++)
    recordLoaded(cache, `key-${index}`, index);
  assert.equal(cache.size, cacheLimit);
  recordLoaded(cache, 'key-3', 33);
  assert.deepEqual([...cache.values()], [0, 1, 2, 4, 5, 6, 7, 33]);
  recordLoaded(cache, 'key-8', 8);
  assert.equal(cache.size, cacheLimit);
  assert.equal(cache.has('key-0'), false);
  assert.equal(cache.get('key-3'), 33);
  assert.equal(cache.has('key-8'), true);
  assert.deepEqual(
    [...cache.keys()],
    ['key-1', 'key-2', 'key-4', 'key-5', 'key-6', 'key-7', 'key-3', 'key-8'],
  );
});

test('load failures distinguish offline cache fallback, session expiry and quiet refreshes', () => {
  const offline = new ApiError(0, 'Could not reach the server.');
  assert.equal(loadFailureMessage(offline, true, false), offlineMessage);
  assert.equal(loadFailureMessage(offline, false, false), offline.message);
  assert.equal(loadFailureMessage(offline, true, true), null);
  const expired = new ApiError(401, 'Your sign-in is no longer active.');
  assert.equal(loadFailureMessage(expired, true, false), null);
  assert.equal(
    loadFailureMessage(new Error('Server rejected the request.'), true, false),
    'Server rejected the request.',
  );
});

test('the loading skeleton only appears before data arrives or while a request is in flight', () => {
  assert.equal(isInitialLoad(false, false, true, false), true);
  assert.equal(isInitialLoad(false, true, true, true), true);
  assert.equal(isInitialLoad(false, true, true, false), false);
  assert.equal(isInitialLoad(false, false, false, false), false);
  assert.equal(isInitialLoad(true, false, true, true), false);
});

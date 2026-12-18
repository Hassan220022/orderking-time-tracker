import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canUseNativeGlass } from '../src/navigation-material';

test('native navigation glass requires iOS, the compiled and runtime APIs, and an accessibility preference that permits transparency', () => {
  assert.equal(canUseNativeGlass('ios', true, true, false), true);
  assert.equal(canUseNativeGlass('ios', false, true, false), false);
  assert.equal(canUseNativeGlass('ios', true, false, false), false);
  assert.equal(canUseNativeGlass('ios', true, true, true), false);
  assert.equal(canUseNativeGlass('ios', true, true), false);
  assert.equal(canUseNativeGlass('android', true, true, false), false);
  assert.equal(canUseNativeGlass('web', true, true, false), false);
});

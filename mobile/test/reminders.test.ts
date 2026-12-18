import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Shift } from '../src/api';
import { localReminderDate, planReminders } from '../src/reminder-plan';

const now = Date.parse('2026-12-17T12:00:00Z');
const shift = (index: number, minutes: number): Shift => ({
  id: String(index),
  user_id: 'staff',
  planned_start: new Date(now + minutes * 60_000).toISOString(),
  planned_end: new Date(now + minutes * 60_000 + 3_600_000).toISOString(),
  location: null,
  status: 'scheduled',
});

test('past shifts do not consume reminder slots and the future reminders are ordered', () => {
  const future = planReminders(
    [
      shift(18, 60),
      ...Array.from({ length: 17 }, (_, index) => shift(index, -1)),
      shift(19, 30),
    ],
    null,
    [],
    now,
  );
  assert.deepEqual(
    future.map((item) => item.key.split(':')[1]),
    ['19', '18'],
  );
});

test('a trigger that passed meanwhile is ignored without affecting later dates', () => {
  assert.equal(localReminderDate(now - 1, now, now + 60_000), null);
  assert.equal(
    localReminderDate(now + 20_000, now, now + 60_000)?.getTime(),
    now + 80_000,
  );
});

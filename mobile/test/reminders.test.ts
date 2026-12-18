import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry, Shift } from '../src/api';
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

const rules = [
  { id: 'r-long', min_work_minutes: 540, required_break_minutes: 45 },
  { id: 'r-short', min_work_minutes: 360, required_break_minutes: 30 },
];
const openEntry = (clockIn: number, overrides: Partial<Entry> = {}): Entry => ({
  id: 'entry-1',
  user_id: 'staff',
  shift_id: null,
  clock_in: new Date(clockIn).toISOString(),
  clock_out: null,
  status: 'pending',
  corrected_by: null,
  correction_note: null,
  breaks: [],
  worked_minutes: 0,
  overtime_minutes: 0,
  late_minutes: 0,
  break_warning: null,
  ...overrides,
});

test('a clocked-in entry gets one break reminder using the smallest matching rule', () => {
  const entry = openEntry(now - 60 * 60_000);
  const reminders = planReminders([], entry, [...rules].reverse(), now);
  const expectedDate = now - 60 * 60_000 + 360 * 60_000;
  assert.deepEqual(reminders, [
    {
      key: `break:entry-1:${expectedDate}`,
      title: 'A break is due',
      body: 'Your shift calls for a 30-minute break.',
      date: expectedDate,
    },
  ]);
});

test('a recorded break delays the break reminder by the break duration', () => {
  const entry = openEntry(now - 300 * 60_000, {
    breaks: [
      {
        id: 'b1',
        time_entry_id: 'entry-1',
        start_at: new Date(now - 260 * 60_000).toISOString(),
        end_at: new Date(now - 240 * 60_000).toISOString(),
      },
    ],
  });
  const reminders = planReminders([], entry, rules, now);
  const expectedDate = now - 300 * 60_000 + 20 * 60_000 + 360 * 60_000;
  assert.deepEqual(reminders, [
    {
      key: `break:entry-1:${expectedDate}`,
      title: 'A break is due',
      body: 'Your shift calls for a 30-minute break.',
      date: expectedDate,
    },
  ]);
});

test('no break reminder is planned while on break, after the break is covered, after the threshold or after clocking out', () => {
  const activeBreak = openEntry(now - 60 * 60_000, {
    breaks: [
      {
        id: 'b1',
        time_entry_id: 'entry-1',
        start_at: new Date(now - 5 * 60_000).toISOString(),
        end_at: null,
      },
    ],
  });
  const coveredBreak = openEntry(now - 300 * 60_000, {
    breaks: [
      {
        id: 'b1',
        time_entry_id: 'entry-1',
        start_at: new Date(now - 260 * 60_000).toISOString(),
        end_at: new Date(now - 215 * 60_000).toISOString(),
      },
    ],
  });
  const pastThreshold = openEntry(now - 600 * 60_000);
  const clockedOut = openEntry(now - 60 * 60_000, {
    clock_out: new Date(now - 30 * 60_000).toISOString(),
  });
  for (const entry of [activeBreak, coveredBreak, pastThreshold, clockedOut])
    assert.deepEqual(planReminders([], entry, rules, now), []);
  assert.equal(
    planReminders([shift(1, 60)], activeBreak, rules, now).length,
    1,
    'shift reminders still apply while a break reminder is withheld',
  );
});

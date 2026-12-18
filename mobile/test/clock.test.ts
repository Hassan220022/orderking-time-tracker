import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  breakSeconds,
  dayKey,
  duration,
  formatTimer,
  neededBreak,
  netSeconds,
  dayStart,
  weekStart,
  workedInWindow,
} from '../src/clock';
import type { Break } from '../src/api';

const first = '2026-12-17T08:00:00Z';
const breaks: Break[] = [
  {
    id: 'b1',
    time_entry_id: 't1',
    start_at: '2026-12-17T09:00:00Z',
    end_at: '2026-12-17T09:15:00Z',
  },
  {
    id: 'b2',
    time_entry_id: 't1',
    start_at: '2026-12-17T10:00:00Z',
    end_at: null,
  },
];
const rules = [
  { id: 'r1', min_work_minutes: 360, required_break_minutes: 30 },
  { id: 'r2', min_work_minutes: 540, required_break_minutes: 45 },
];

test('running timer excludes closed and active breaks', () => {
  const now = Date.parse('2026-12-17T10:07:45Z');
  assert.equal(breakSeconds(breaks, now), 22 * 60 + 45);
  assert.equal(formatTimer(netSeconds(first, breaks, now)), '01:45:00');
  assert.equal(
    netSeconds(first, breaks, Date.parse('2026-12-17T10:15:00Z')),
    6300,
  );
});
test('clock is clamped against a slightly early local clock', () => {
  assert.equal(netSeconds(first, [], Date.parse(first) - 1000), 0);
  assert.equal(formatTimer(NaN), '00:00:00');
  assert.equal(formatTimer(24 * 60 * 60 + 1), '24:00:01');
});
test('elapsed shift policy progresses across thresholds without double-counting', () => {
  assert.equal(neededBreak(rules, 359, 0), 0);
  assert.equal(neededBreak(rules, 360, 15), 15);
  assert.equal(neededBreak(rules, 550, 35), 10);
  assert.equal(neededBreak(rules, 360, 30), 0);
});
test('Cairo calendar boundaries and Monday week grouping are deterministic', () => {
  assert.equal(dayKey('2026-12-17T22:30:00Z'), '2026-12-18');
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
  assert.equal(weekStart('2026-12-21'), '2026-12-21');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(duration(125.1), '2h 5m');
});

test('Cairo midnight accounting clips overnight work and cross-midnight breaks', () => {
  const key = '2026-12-18';
  const from = dayStart(key);
  const to = dayStart(addDays(key, 1));
  assert.equal(new Date(from).toISOString(), '2026-12-17T22:00:00.000Z');
  assert.equal(dayKey(from - 1), '2026-12-17');
  assert.equal(dayKey(from), key);
  const pause = {
    id: 'break-1',
    time_entry_id: 'entry-1',
    start_at: '2026-12-17T21:55:00Z',
    end_at: '2026-12-17T22:10:00Z',
  };
  const now = Date.parse('2026-12-17T23:00:00Z');
  assert.equal(
    workedInWindow('2026-12-17T21:00:00Z', null, [pause], from, to, now),
    50 * 60_000,
  );
  assert.equal(
    workedInWindow(
      '2026-12-17T21:00:00Z',
      '2026-12-17T22:30:00Z',
      [pause],
      from,
      to,
      now,
    ),
    20 * 60_000,
  );
});

test('Cairo DST day-start resolves to the actual date boundary', () => {
  const key = '2026-04-24';
  const from = dayStart(key);
  assert.equal(dayKey(from), key);
  assert.equal(dayKey(from - 1), '2026-04-23');
  assert.equal(dayStart(addDays(key, 1)) - from, 23 * 3_600_000);
});

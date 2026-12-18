import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeReport,
  currentReportWeek,
  reportCsv,
  reportDateKey,
  reportDayBoundary,
  reportWeekStart,
  type ReportEntry,
} from '../src/reports.js';

const now = new Date('2026-12-17T09:00:00Z');
const entries: ReportEntry[] = [
  {
    user_id: 'staff-a',
    clock_in: '2026-12-13T22:10:00Z',
    clock_out: '2026-12-14T06:10:00Z',
    worked_minutes: 450,
    overtime_minutes: 0,
    late_minutes: 10,
  },
  {
    user_id: 'staff-a',
    clock_in: '2026-12-17T08:09:00Z',
    clock_out: '2026-12-17T17:00:00Z',
    worked_minutes: 501,
    overtime_minutes: 21,
    late_minutes: 9,
  },
  {
    user_id: 'staff-a',
    clock_in: '2026-12-17T08:10:00Z',
    clock_out: null,
    worked_minutes: 60,
    overtime_minutes: 0,
    late_minutes: 10,
  },
  {
    user_id: 'staff-a',
    clock_in: '2026-12-20T22:00:00Z',
    clock_out: '2026-12-21T06:00:00Z',
    worked_minutes: 480,
    overtime_minutes: 0,
    late_minutes: 0,
  },
];
const from = '2026-12-14',
  to = '2026-12-20';
test('Cairo dates and week boundaries are independent of server TZ', () => {
  assert.equal(reportDateKey('2026-12-13T22:10:00Z'), '2026-12-14');
  assert.equal(reportWeekStart('2026-12-20'), '2026-12-14');
  assert.deepEqual(currentReportWeek(now), {
    today: '2026-12-17',
    monday: '2026-12-14',
    sunday: '2026-12-20',
  });
  assert.equal(reportDayBoundary('2026-12-17'), '2026-12-16T22:00:00.000Z');
  const dstBoundary = reportDayBoundary('2026-04-24');
  assert.equal(reportDateKey(dstBoundary), '2026-04-24');
  assert.equal(
    reportDateKey(new Date(Date.parse(dstBoundary) - 1)),
    '2026-04-23',
  );
});
test('summarizes completed hours and overtime, counts late open entries separately', () => {
  const summary = makeReport(entries, 1, 'day', from, to, undefined, now);
  assert.deepEqual(summary.items, [
    { period: '2026-12-14', hours: 7.5, overtime_hours: 0, late_arrivals: 1 },
    {
      period: '2026-12-17',
      hours: 8.35,
      overtime_hours: 0.35,
      late_arrivals: 2,
    },
  ]);
  assert.deepEqual(summary.kpis, {
    clocked_in_now: 1,
    hours_this_week: 15.85,
    overtime_hours: 0.35,
    late_arrivals_today: 2,
  });
});
test('supports Monday weeks and calendar months, rounds after aggregating, and emits the same CSV data', () => {
  const weekly = makeReport(entries, 1, 'week', from, to, undefined, now);
  assert.deepEqual(weekly.items, [
    {
      period: '2026-12-14',
      hours: 15.85,
      overtime_hours: 0.35,
      late_arrivals: 3,
    },
  ]);
  const monthly = makeReport(entries, 1, 'month', from, to, undefined, now);
  assert.equal(monthly.items[0]?.period, '2026-12');
  assert.equal(
    reportCsv(monthly),
    'period,hours,overtime_hours,late_arrivals\r\n2026-12,15.85,0.35,3\r\n',
  );
  assert.equal(
    reportCsv({ ...monthly, items: [] }),
    'period,hours,overtime_hours,late_arrivals\r\n',
  );
});

test('KPI week stays current, independent of report date filter, while employee filter applies to both', () => {
  const result = makeReport(
    [...entries, { ...entries[0]!, user_id: 'staff-b' }],
    1,
    'day',
    '2026-12-07',
    '2026-12-13',
    'staff-a',
    now,
  );
  assert.deepEqual(result.items, []);
  assert.equal(result.kpis.hours_this_week, 15.85);
  assert.equal(result.kpis.clocked_in_now, 1);
  assert.equal(result.kpis.late_arrivals_today, 2);
});

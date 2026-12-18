export type ReportGroup = 'day' | 'week' | 'month';
export type ReportEntry = {
  user_id: string;
  clock_in: string;
  clock_out: string | null;
  worked_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
};
export type ReportRow = {
  period: string;
  hours: number;
  overtime_hours: number;
  late_arrivals: number;
};
export type ReportKpis = {
  clocked_in_now: number;
  hours_this_week: number;
  overtime_hours: number;
  late_arrivals_today: number;
};
export type Summary = { items: ReportRow[]; kpis: ReportKpis };

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function reportDateKey(date: string | Date = new Date()): string {
  const parts = formatter.formatToParts(
    typeof date === 'string' ? new Date(date) : date,
  );
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function reportAddDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function reportWeekStart(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return reportAddDays(date, -((weekday + 6) % 7));
}
export function reportDayBoundary(date: string): string {
  // Find the first instant on or after the requested Cairo date. Unlike offset
  // arithmetic, this still works when a DST transition skips local midnight.
  const approximate = Date.parse(`${date}T00:00:00Z`);
  let low = approximate - 36e5 * 16,
    high = approximate + 36e5 * 16;
  if (!Number.isFinite(low) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))
    throw new RangeError('Invalid report date.');
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (reportDateKey(new Date(mid)) < date) low = mid + 1;
    else high = mid;
  }
  return new Date(low).toISOString();
}
export function currentReportWeek(now = new Date()): {
  today: string;
  monday: string;
  sunday: string;
} {
  const today = reportDateKey(now),
    monday = reportWeekStart(today);
  return { today, monday, sunday: reportAddDays(monday, 6) };
}
const minutesToHours = (minutes: number) =>
  Math.round((minutes * 100) / 60) / 100;

type Accumulator = { work: number; overtime: number; lates: number };
const zero = (): Accumulator => ({ work: 0, overtime: 0, lates: 0 });
function accumulate(bucket: Accumulator, entry: ReportEntry) {
  if (entry.clock_out) {
    bucket.work += entry.worked_minutes;
    bucket.overtime += entry.overtime_minutes;
  }
  if (entry.late_minutes > 0) bucket.lates++;
}
export function makeReport(
  rows: ReadonlyArray<ReportEntry>,
  activeCount: number,
  groupBy: ReportGroup,
  from?: string,
  to?: string,
  employeeId?: string,
  now = new Date(),
): Summary {
  const { today, monday, sunday } = currentReportWeek(now);
  const buckets = new Map<string, Accumulator>();
  const weekly = zero();
  let lateToday = 0;
  for (const entry of rows) {
    if (employeeId && entry.user_id !== employeeId) continue;
    const localDate = reportDateKey(entry.clock_in);
    if (localDate >= monday && localDate <= sunday) accumulate(weekly, entry);
    if (localDate === today && entry.late_minutes > 0) lateToday++;
    if ((from && localDate < from) || (to && localDate > to)) continue;
    const period =
      groupBy === 'week'
        ? reportWeekStart(localDate)
        : groupBy === 'month'
          ? localDate.slice(0, 7)
          : localDate;
    const bucket = buckets.get(period) ?? zero();
    accumulate(bucket, entry);
    buckets.set(period, bucket);
  }
  return {
    items: [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, bucket]) => ({
        period,
        hours: minutesToHours(bucket.work),
        overtime_hours: minutesToHours(bucket.overtime),
        late_arrivals: bucket.lates,
      })),
    kpis: {
      clocked_in_now: activeCount,
      hours_this_week: minutesToHours(weekly.work),
      overtime_hours: minutesToHours(weekly.overtime),
      late_arrivals_today: lateToday,
    },
  };
}
export function reportCsv(result: Summary): string {
  // Period values come from date formatting, never user-provided free text.
  const rows = result.items.map((row) =>
    [
      row.period,
      row.hours.toFixed(2),
      row.overtime_hours.toFixed(2),
      row.late_arrivals,
    ].join(','),
  );
  return (
    ['period,hours,overtime_hours,late_arrivals', ...rows].join('\r\n') + '\r\n'
  );
}

/** Merge only touching/overlapping periods; never request an irrelevant gap. */
export function reportQueryWindows(
  from: string,
  to: string,
  monday: string,
  sunday: string,
) {
  const windows = [
    { from, to },
    { from: monday, to: sunday },
  ].sort((a, b) => a.from.localeCompare(b.from));
  const first = windows[0]!;
  const next = windows[1]!;
  const merged =
    next.from <= reportAddDays(first.to, 1)
      ? [{ from: first.from, to: first.to > next.to ? first.to : next.to }]
      : windows;
  return merged.map((window) => ({
    lower: reportDayBoundary(window.from),
    upper: reportDayBoundary(reportAddDays(window.to, 1)),
  }));
}

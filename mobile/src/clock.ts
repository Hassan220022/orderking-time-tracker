import { businessZone, type Break, type Rule } from './api';

const dayParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: businessZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function dayKey(date: number | string | Date): string {
  const parts = Object.fromEntries(
    dayParts
      .formatToParts(new Date(date))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function addDays(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function weekStart(key: string): string {
  const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
  return addDays(key, -((weekday + 6) % 7));
}
export function displayTime(value: string | number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: businessZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));
}
export function displayDay(key: string, withYear = false): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(new Date(`${key}T12:00:00Z`));
}
export function dateLong(value: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: businessZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(value));
}
export const secondsSince = (iso: string, now: number) =>
  Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
export const breakSeconds = (breaks: Break[], now: number) =>
  breaks.reduce(
    (sum, b) =>
      sum + secondsSince(b.start_at, b.end_at ? Date.parse(b.end_at) : now),
    0,
  );
export const netSeconds = (start: string, breaks: Break[], now: number) =>
  Math.max(0, secondsSince(start, now) - breakSeconds(breaks, now));
export function formatTimer(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return [Math.floor(safe / 3600), Math.floor(safe / 60) % 60, safe % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
export const duration = (minutes: number) => {
  const n = Math.max(0, Math.floor(minutes));
  const h = Math.floor(n / 60);
  return h ? `${h}h ${n % 60}m` : `${n}m`;
};
export function neededBreak(rules: Rule[], net: number, taken: number): number {
  return Math.max(
    0,
    ...rules
      .filter((rule) => net >= rule.min_work_minutes)
      .map((rule) => rule.required_break_minutes - taken),
  );
}
/** Find the first UTC instant with this Cairo calendar date, including DST transitions. */
export function dayStart(key: string): number {
  const center = Date.parse(key + 'T12:00:00Z');
  let before = center - 36 * 3_600_000;
  let after = center + 12 * 3_600_000;
  while (after - before > 1) {
    const mid = Math.floor((after + before) / 2);
    if (dayKey(mid) < key) before = mid;
    else after = mid;
  }
  return after;
}

export function workedInWindow(
  start: string,
  end: string | null,
  breaks: Break[],
  windowStart: number,
  windowEnd: number,
  now: number,
): number {
  const workStart = Math.max(windowStart, Date.parse(start));
  const workEnd = Math.min(windowEnd, end ? Date.parse(end) : now);
  if (workEnd <= workStart) return 0;
  const pause = breaks.reduce((total, item) => {
    const overlapStart = Math.max(workStart, Date.parse(item.start_at));
    const overlapEnd = Math.min(
      workEnd,
      item.end_at ? Date.parse(item.end_at) : now,
    );
    return total + Math.max(0, overlapEnd - overlapStart);
  }, 0);
  return Math.max(0, workEnd - workStart - pause);
}

import { businessZone, type Break, type Rule } from './api';

const dayParts = new Intl.DateTimeFormat('en-CA', { timeZone: businessZone, year: 'numeric', month: '2-digit', day: '2-digit' });
export function dayKey(date: number | string | Date): string {
  const parts = Object.fromEntries(dayParts.formatToParts(new Date(date)).map(({type,value}) => [type,value]));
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
  return new Intl.DateTimeFormat('en-GB', { timeZone: businessZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
}
export function displayDay(key: string, withYear = false): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).format(new Date(`${key}T12:00:00Z`));
}
export function dateLong(value: number): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: businessZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(value));
}
export const secondsSince = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
export const breakSeconds = (breaks: Break[], now: number) => breaks.reduce((sum, b) => sum + secondsSince(b.start_at, b.end_at ? Date.parse(b.end_at) : now), 0);
export const netSeconds = (start: string, breaks: Break[], now: number) => Math.max(0, secondsSince(start, now) - breakSeconds(breaks, now));
export function formatTimer(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return [Math.floor(safe / 3600), Math.floor(safe / 60) % 60, safe % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
export const duration = (minutes: number) => {
  const n = Math.max(0, Math.floor(minutes));
  const h = Math.floor(n / 60);
  return h ? `${h}h ${n % 60}m` : `${n}m`;
};
export function neededBreak(rules: Rule[], net: number, taken: number): number {
  return Math.max(0, ...rules.filter((rule) => net >= rule.min_work_minutes).map((rule) => rule.required_break_minutes - taken));
}
export function recoveryToken(input: string): string | null {
  try {
    const parsed = new URL(input);
    const hostRoute = parsed.hostname === 'reset-password' && ['', '/'].includes(parsed.pathname);
    const pathRoute = parsed.hostname === '' && parsed.pathname === '/reset-password';
    if (parsed.protocol !== 'timetracker:' || parsed.username || parsed.password || parsed.port || (!hostRoute && !pathRoute)) return null;
    const fragments = new URLSearchParams(parsed.hash.replace(/^#/, ''));
    if (fragments.get('type') !== 'recovery') return null;
    const token = fragments.get('access_token');
    return token && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token : null;
  } catch { return null; }
}

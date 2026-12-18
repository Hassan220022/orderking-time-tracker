export const zone = 'Africa/Cairo';
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const clockFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export const dayKey = (value: Date | string = new Date()) => {
  const p = Object.fromEntries(
    dayFormat
      .formatToParts(typeof value === 'string' ? new Date(value) : value)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
};
const dateAtNoon = (date: string) => new Date(date + 'T12:00:00Z');
export const addDays = (date: string, days: number) => {
  const next = dateAtNoon(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
};
export const startWeek = (date: string) =>
  addDays(date, -((dateAtNoon(date).getUTCDay() + 6) % 7));
export const prettyDate = (key: string, opts?: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(
    'en-GB',
    opts ?? {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    },
  ).format(dateAtNoon(key.slice(0, 10)));
export const prettyTime = (value: string) =>
  clockFormat.format(new Date(value));
export const localInput = (value: string) =>
  dayKey(value) + 'T' + prettyTime(value);
export function fromCairo(input: string) {
  const desired = Date.parse(input + ':00.000Z');
  if (!Number.isFinite(desired))
    throw new Error('Enter a valid Cairo date and time.');
  let point = desired;
  for (let i = 0; i < 4; i++) {
    const observed = Date.parse(
      localInput(new Date(point).toISOString()) + ':00.000Z',
    );
    const diff = desired - observed;
    if (!diff) return new Date(point).toISOString();
    point += diff;
  }
  throw new Error(
    'That local time does not exist because the clocks change. Choose another time.',
  );
}
export function compactHours(hours: number) {
  const total = Math.max(0, Math.round(hours * 60));
  return `${Math.floor(total / 60)}h${total % 60 ? ` ${total % 60}m` : ''}`;
}

/** Place a shift in every Cairo day it touches, using an exclusive end. */
export function shiftOnDay(start: string, end: string, date: string) {
  const startTime = Date.parse(start),
    endTime = Date.parse(end);
  if (
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    endTime <= startTime
  )
    return null;
  const firstDay = dayKey(start);
  const lastDay = dayKey(new Date(endTime - 1));
  if (date < firstDay || date > lastDay) return null;
  const begins = date === firstDay;
  const concludes = dayKey(end) === date;
  return {
    label: begins
      ? `${prettyTime(start)} – ${concludes ? prettyTime(end) : '24:00'}`
      : concludes
        ? `Continues to ${prettyTime(end)}`
        : 'Continues all day',
  };
}

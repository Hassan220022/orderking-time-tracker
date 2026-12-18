import type { Entry, Rule, Shift } from './api';
import { netSeconds } from './clock';

export type Reminder = {
  key: string;
  title: string;
  body: string;
  date: number;
};

export function planReminders(
  shifts: Shift[],
  entry: Entry | null,
  rules: Rule[],
  now: number,
): Reminder[] {
  const reminders: Reminder[] = shifts
    .filter((shift) => shift.status !== 'cancelled')
    .map((shift) => ({
      shift,
      date: Date.parse(shift.planned_start) - 15 * 60_000,
    }))
    .filter(({ date }) => date > now + 5_000)
    .sort((a, b) => a.date - b.date)
    .slice(0, 16)
    .map(({ shift, date }) => ({
      key: `shift:${shift.id}:${date}`,
      title: 'Your shift starts in 15 minutes',
      body: shift.location || 'Open Time Tracker to view your shift.',
      date,
    }));

  if (
    entry &&
    !entry.clock_out &&
    !entry.breaks.some((pause) => !pause.end_at)
  ) {
    const taken = entry.breaks.reduce(
      (sum, pause) =>
        sum +
        (pause.end_at
          ? Math.max(0, Date.parse(pause.end_at) - Date.parse(pause.start_at))
          : 0),
      0,
    );
    const worked = netSeconds(entry.clock_in, entry.breaks, now) * 1000;
    const rule = [...rules]
      .sort((a, b) => a.min_work_minutes - b.min_work_minutes)
      .find(
        (item) =>
          item.required_break_minutes * 60_000 > taken &&
          item.min_work_minutes * 60_000 - worked > 5_000,
      );
    if (rule) {
      const date =
        Date.parse(entry.clock_in) + taken + rule.min_work_minutes * 60_000;
      if (date > now + 5_000)
        reminders.push({
          key: `break:${entry.id}:${date}`,
          title: 'A break is due',
          body: `Your shift calls for a ${rule.required_break_minutes}-minute break.`,
          date,
        });
    }
  }

  return reminders;
}

export function localReminderDate(
  date: number,
  serverNow: number,
  localNow: number,
): Date | null {
  const delay = date - serverNow;
  return Number.isFinite(delay) && delay > 1_000
    ? new Date(localNow + delay)
    : null;
}

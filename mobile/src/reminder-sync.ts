import type { Reminder } from './reminder-plan';

export type ScheduledReminder = {
  identifier: string;
  content: { data?: Record<string, unknown> | null };
};

export function diffReminderSchedule(
  planned: Reminder[],
  existing: ScheduledReminder[],
): { cancel: string[]; schedule: Reminder[] } {
  const desired = new Map(planned.map((item) => [item.key, item]));
  const cancel: string[] = [];
  for (const item of existing) {
    const key = item.content.data?.key;
    if (typeof key === 'string' && desired.has(key)) {
      desired.delete(key);
      continue;
    }
    cancel.push(item.identifier);
  }
  return { cancel, schedule: [...desired.values()] };
}

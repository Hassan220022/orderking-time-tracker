import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Reminder } from '../src/reminder-plan';
import { diffReminderSchedule } from '../src/reminder-sync';

const reminder = (key: string): Reminder => ({
  key,
  title: 'Title ' + key,
  body: 'Body ' + key,
  date: 1000,
});

test('unchanged reminders stay scheduled and stale ones are cancelled before new ones are added', () => {
  const planned = [reminder('break:e1:10'), reminder('shift:s2:20')];
  const existing = [
    {
      identifier: 'notification-keep',
      content: { data: { namespace: 'ns', key: 'shift:s2:20' } },
    },
    {
      identifier: 'notification-stale',
      content: { data: { namespace: 'ns', key: 'shift:s1:5' } },
    },
    {
      identifier: 'notification-foreign',
      content: { data: { namespace: 'ns', key: 42 } },
    },
  ];
  assert.deepEqual(diffReminderSchedule(planned, existing), {
    cancel: ['notification-stale', 'notification-foreign'],
    schedule: [reminder('break:e1:10')],
  });
});

test('an empty schedule cancels every existing reminder of this kind', () => {
  const existing = [
    { identifier: 'a', content: { data: { key: 'shift:s1:5' } } },
    { identifier: 'b', content: { data: null } },
  ];
  assert.deepEqual(diffReminderSchedule([], existing), {
    cancel: ['a', 'b'],
    schedule: [],
  });
  assert.deepEqual(
    diffReminderSchedule([reminder('shift:s1:5')], []).schedule.map(
      (item) => item.key,
    ),
    ['shift:s1:5'],
  );
});

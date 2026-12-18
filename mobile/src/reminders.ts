import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { serverNow, type Entry, type Rule, type Shift } from './api';
import { localReminderDate, planReminders } from './reminder-plan';

const storageKey = 'orderking.timetracker.reminders.v1';
const namespace = 'orderking-local-clock';
const channelId = 'clock-reminders';
export const supportsReminders =
  Platform.OS === 'ios' || Platform.OS === 'android';
const notifications = () => import('expo-notifications');
type Notifications = Awaited<ReturnType<typeof notifications>>;
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.catch(() => undefined).then(work);
  queue = next;
  return next;
}

async function cancelOwned(n: Notifications) {
  const existing = await n.getAllScheduledNotificationsAsync();
  await Promise.all(
    existing
      .filter((item) => item.content.data?.namespace === namespace)
      .map((item) => n.cancelScheduledNotificationAsync(item.identifier)),
  );
}

async function clearPreference(n: Notifications) {
  await SecureStore.deleteItemAsync(storageKey);
  await cancelOwned(n);
}

function setHandler(n: Notifications) {
  n.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export function remindersEnabled() {
  return enqueue(async () => {
    if (
      !supportsReminders ||
      (await SecureStore.getItemAsync(storageKey)) !== 'on'
    )
      return false;
    const n = await notifications();
    if ((await n.getPermissionsAsync()).granted) return true;
    await clearPreference(n);
    return false;
  });
}

export function setRemindersEnabled(enabled: boolean) {
  return enqueue(async () => {
    if (!supportsReminders) return false;
    const n = await notifications();
    if (!enabled) {
      await clearPreference(n);
      return false;
    }
    if (Platform.OS === 'android')
      await n.setNotificationChannelAsync(channelId, {
        name: 'Shift and break reminders',
        importance: n.AndroidImportance.DEFAULT,
      });
    const permission = await n.getPermissionsAsync();
    if (
      !(
        permission.granted ||
        (permission.canAskAgain && (await n.requestPermissionsAsync()).granted)
      )
    ) {
      await clearPreference(n);
      return false;
    }
    setHandler(n);
    await SecureStore.setItemAsync(storageKey, 'on');
    return true;
  });
}

export function syncReminders(
  enabled: boolean,
  shifts: Shift[],
  entry: Entry | null,
  rules: Rule[],
) {
  return enqueue(async () => {
    if (
      !supportsReminders ||
      !enabled ||
      (await SecureStore.getItemAsync(storageKey)) !== 'on'
    )
      return false;
    const n = await notifications();
    if (!(await n.getPermissionsAsync()).granted) {
      await clearPreference(n);
      return false;
    }
    setHandler(n);
    const desired = new Map(
      planReminders(shifts, entry, rules, serverNow()).map((item) => [
        item.key,
        item,
      ]),
    );
    const existing = (await n.getAllScheduledNotificationsAsync()).filter(
      (item) => item.content.data?.namespace === namespace,
    );
    for (const item of existing) {
      const key = item.content.data?.key;
      if (typeof key === 'string' && desired.has(key)) {
        desired.delete(key);
        continue;
      }
      await n.cancelScheduledNotificationAsync(item.identifier);
    }
    let schedulingError: unknown;
    for (const [key, value] of desired) {
      const date = localReminderDate(value.date, serverNow(), Date.now());
      if (!date) continue;
      try {
        await n.scheduleNotificationAsync({
          content: {
            title: value.title,
            body: value.body,
            data: { namespace, key },
          },
          trigger: {
            type: n.SchedulableTriggerInputTypes.DATE,
            date,
            channelId,
          },
        });
      } catch (error) {
        // A race with the local clock shouldn't prevent later reminders.
        if (date.getTime() > Date.now()) schedulingError ??= error;
      }
    }
    if (schedulingError) throw schedulingError;
    return true;
  });
}

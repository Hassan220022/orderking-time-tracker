import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { parseSession, type Session } from './auth-shared';

const key = 'orderking.timetracker.session.v2';
// Browser export is a demo. Do not put the bearer token in web localStorage or URL.
let webSession: Session | null = null;
const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

let queue: Promise<void> = Promise.resolve();
export function storeSession(session: Session | null) {
  if (Platform.OS === 'web') {
    webSession = session;
    return Promise.resolve();
  }
  queue = queue
    .catch(() => undefined)
    .then(async () => {
      if (session)
        await SecureStore.setItemAsync(key, JSON.stringify(session), options);
      else await SecureStore.deleteItemAsync(key, options);
      // Remove access tokens persisted by previous app versions.
      await SecureStore.deleteItemAsync(
        'orderking.timetracker.session.v1',
        options,
      ).catch(() => undefined);
    });
  return queue;
}

export async function readSession(): Promise<Session | null> {
  if (Platform.OS === 'web') return webSession;
  const stored = await SecureStore.getItemAsync(key, options);
  if (!stored) {
    await SecureStore.deleteItemAsync(
      'orderking.timetracker.session.v1',
      options,
    ).catch(() => undefined);
    return null;
  }
  try {
    return parseSession(JSON.parse(stored));
  } catch {
    return null;
  }
}

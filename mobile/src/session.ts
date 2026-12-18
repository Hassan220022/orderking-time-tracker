import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { Session } from './auth-shared';
import { createSessionStore } from './session-store';

// Browser export is a demo. Do not put the bearer token in web localStorage or URL.
let webSession: Session | null = null;
const nativeOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const nativeStore = createSessionStore<SecureStore.SecureStoreOptions>(
  {
    getItem: (key, options) => SecureStore.getItemAsync(key, options),
    setItem: (key, value, options) =>
      SecureStore.setItemAsync(key, value, options),
    deleteItem: (key, options) => SecureStore.deleteItemAsync(key, options),
  },
  nativeOptions,
);

export function storeSession(session: Session | null) {
  if (Platform.OS === 'web') {
    webSession = session;
    return Promise.resolve();
  }
  return nativeStore.store(session);
}

export async function readSession(): Promise<Session | null> {
  if (Platform.OS === 'web') return webSession;
  return nativeStore.read();
}

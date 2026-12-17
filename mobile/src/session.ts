import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { Session } from './api';

const key = 'orderking.timetracker.session.v1';
// Browser export is a demo. Do not put the bearer token in web localStorage or URL.
let webSession: Session | null = null;
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function storeSession(session: Session | null) {
  if (Platform.OS === 'web') { webSession = session; return; }
  if (session) await SecureStore.setItemAsync(key, JSON.stringify(session), options);
  else await SecureStore.deleteItemAsync(key, options);
}

export async function readSession(): Promise<Session | null> {
  if (Platform.OS === 'web') return webSession;
  const stored = await SecureStore.getItemAsync(key, options);
  if (!stored) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || !('access_token' in parsed) || !('expires_at' in parsed)
      || typeof parsed.access_token !== 'string' || typeof parsed.expires_at !== 'number'
      || !Number.isFinite(parsed.expires_at)) return null;
    return { access_token: parsed.access_token, expires_at: parsed.expires_at };
  } catch { return null; }
}

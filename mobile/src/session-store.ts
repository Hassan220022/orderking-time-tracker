import { parseSession, type Session } from './auth-shared';

export const sessionKey = 'orderking.timetracker.session.v2';
export const legacySessionKey = 'orderking.timetracker.session.v1';

export type SessionStorage<O> = {
  getItem(key: string, options: O): Promise<string | null>;
  setItem(key: string, value: string, options: O): Promise<void>;
  deleteItem(key: string, options: O): Promise<void>;
};

export function decodeStoredSession(stored: string | null): Session | null {
  if (!stored) return null;
  try {
    return parseSession(JSON.parse(stored));
  } catch {
    return null;
  }
}

/** Ordered persistence for the saved session, keyed by one storage backend. */
export function createSessionStore<O>(storage: SessionStorage<O>, options: O) {
  let queue: Promise<void> = Promise.resolve();
  const dropLegacy = () =>
    storage.deleteItem(legacySessionKey, options).catch(() => undefined);
  return {
    store(session: Session | null) {
      queue = queue
        .catch(() => undefined)
        .then(async () => {
          if (session)
            await storage.setItem(sessionKey, JSON.stringify(session), options);
          else await storage.deleteItem(sessionKey, options);
          // Remove access tokens persisted by previous app versions.
          await dropLegacy();
        });
      return queue;
    },
    async read(): Promise<Session | null> {
      const stored = await storage.getItem(sessionKey, options);
      if (!stored) {
        await dropLegacy();
        return null;
      }
      return decodeStoredSession(stored);
    },
  };
}

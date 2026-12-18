export type Session = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
};

export function parseSession(value: unknown): Session | null {
  if (!value || typeof value !== 'object') return null;
  const token = 'access_token' in value ? value.access_token : null;
  const refresh = 'refresh_token' in value ? value.refresh_token : null;
  const expires = 'expires_at' in value ? value.expires_at : null;
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    typeof refresh !== 'string' ||
    refresh.length === 0 ||
    typeof expires !== 'number' ||
    !Number.isFinite(expires) ||
    expires <= 0
  )
    return null;
  return { access_token: token, refresh_token: refresh, expires_at: expires };
}

export function accessRefreshDelay(expiresAt: number, now: number) {
  return Math.max(0, expiresAt * 1000 - now - 60_000);
}

type Active = { session: Session; knownTokens: Set<string> };

/** One refresh per sign-in, with no redirection into a different account. */
export class AuthCoordinator {
  #active: Active | undefined;
  #job: { owner: Active; promise: Promise<Session | null> } | undefined;
  #onSession: ((session: Session) => void) | undefined;

  setSession(session: Session | null, onSession?: (session: Session) => void) {
    this.#active = session
      ? { session, knownTokens: new Set([session.access_token]) }
      : undefined;
    this.#onSession = onSession;
  }

  current(token: string): Session | null {
    return this.#active?.knownTokens.has(token) ? this.#active.session : null;
  }

  activeSession(): Session | null {
    return this.#active?.session ?? null;
  }

  /** Stable per-sign-in marker; replaced on sign-out and on a new sign-in. */
  activeIdentity(): object | null {
    return this.#active ?? null;
  }

  sessionFor(identity: object): Session | null {
    const active = this.#active;
    return active && active === identity ? active.session : null;
  }

  refresh(
    token: string,
    request: (refreshToken: string) => Promise<Session>,
  ): Promise<Session | null> {
    const owner = this.#active;
    if (!owner?.knownTokens.has(token)) return Promise.resolve(null);
    if (owner.session.access_token !== token)
      return Promise.resolve(owner.session);
    if (this.#job?.owner === owner) return this.#job.promise;

    const promise = request(owner.session.refresh_token)
      .then((session) => {
        if (this.#active !== owner) return null;
        owner.session = session;
        owner.knownTokens.add(session.access_token);
        if (owner.knownTokens.size > 4) {
          const oldest = owner.knownTokens.values().next().value;
          if (oldest) owner.knownTokens.delete(oldest);
        }
        this.#onSession?.(session);
        return session;
      })
      .finally(() => {
        if (this.#job?.promise === promise) this.#job = undefined;
      });
    this.#job = { owner, promise };
    return promise;
  }
}

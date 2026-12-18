import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BarChart3,
  CalendarDays,
  CalendarRange,
  Clock3,
  LayoutDashboard,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react';
import { realtime, type Profile, type Session } from './api';
import {
  createSessionClient,
  readSession,
  readTheme,
  storeSession,
  storeTheme,
} from './session';
import { Logo, SignIn } from './auth';
import { Entries } from './entries';
import { Overview, PageHeader, type LiveState } from './overview';
import { Planner } from './planner';
import { Reports } from './reports';
import { Avatar, Failure, Skeleton, Toast } from './ui';
import './style.css';

type Tab = 'overview' | 'entries' | 'planner';
type Notice = { kind: 'ok' | 'error'; text: string };
let nextSubscription = 0;
const config = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'entries', label: 'Time entries', Icon: Clock3 },
  { id: 'planner', label: 'Shifts & reports', Icon: CalendarDays },
] as const;
function getTab(): Tab {
  const route = window.location.hash.replace(/^#/, '').split('/')[0];
  return route === 'entries' || route === 'planner' ? route : 'overview';
}
function App() {
  const [session, setSession] = useState<Session | null>(readSession);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [authNotice, setAuthNotice] = useState('');
  const [authError, setAuthError] = useState('');
  const [authAttempt, setAuthAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>(getTab);
  const [sub, setSub] = useState<'planner' | 'reports'>(
    window.location.hash.endsWith('/reports') ? 'reports' : 'planner',
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(readTheme);
  const [revision, setRevision] = useState(0);
  const [live, setLive] = useState<LiveState>('polling');
  const closeToast = useCallback(() => setNotice(null), []);
  const clearSession = useCallback((message = '') => {
    storeSession(null);
    setSession(null);
    setProfile(null);
    setAuthNotice(message);
    setAuthError('');
    setNotice(null);
  }, []);
  const [client] = useState(() =>
    createSessionClient({
      initial: session,
      onRefresh: (next) => {
        storeSession(next);
        setSession(next);
      },
      onInvalid: clearSession,
    }),
  );
  const logOut = useCallback(() => {
    client.replace(null);
    clearSession();
  }, [client, clearSession]);
  function logIn(value: Session, user: Profile) {
    client.replace(value);
    storeSession(value);
    setProfile(user);
    setSession(value);
    setAuthNotice('');
    setNotice({ kind: 'ok', text: 'Signed in successfully.' });
  }
  const navigate = (page: Tab, child: 'planner' | 'reports' = 'planner') => {
    setTab(page);
    setSub(child);
    window.location.hash =
      page + (page === 'planner' && child === 'reports' ? '/reports' : '');
  };
  useEffect(() => {
    function sync() {
      setTab(getTab());
      setSub(window.location.hash.endsWith('/reports') ? 'reports' : 'planner');
    }
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    storeTheme(theme);
  }, [theme]);
  const signedIn = !!session;
  const hasProfile = !!profile;
  const profileId = profile?.id ?? null;
  const accessToken = session?.access_token ?? null;
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  useEffect(() => {
    if (!signedIn || hasProfile || authAttempt < 0) return;
    const controller = new AbortController();
    client
      .request<Profile>('/auth/me', { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.role !== 'admin' && result.role !== 'manager') {
          client.replace(null);
          clearSession('Managers and admins only.');
          return;
        }
        setProfile(result);
        setAuthError('');
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Could not restore the workspace session.',
        );
      });
    return () => controller.abort();
  }, [client, signedIn, hasProfile, authAttempt, clearSession]);
  useEffect(() => {
    if (!session) return;
    let closed = false;
    let timer: number | undefined;
    const schedule = (retryDelay?: number) => {
      window.clearTimeout(timer);
      if (closed) return;
      timer = window.setTimeout(
        () => {
          void client.refresh().catch(() => schedule(30_000));
        },
        retryDelay ??
          Math.max(
            0,
            Math.min(client.millisecondsUntilRefresh(), 2_147_483_647),
          ),
      );
    };
    const resume = () => {
      if (!document.hidden) schedule();
    };
    schedule();
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [client, session]);
  useEffect(() => {
    if (!realtime || !accessToken) return;
    void realtime.realtime.setAuth(accessToken).catch(() => {});
  }, [accessToken]);
  useEffect(() => {
    if (!signedIn || !profileId || tab !== 'overview') return;
    let channel: ReturnType<NonNullable<typeof realtime>['channel']> | null =
      null;
    let disposed = false;
    let debounce: number | undefined;
    const update = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => setRevision((x) => x + 1), 250);
    };
    if (realtime) {
      setLive('connecting');
      const token = accessTokenRef.current;
      void (token ? realtime.realtime.setAuth(token) : Promise.resolve())
        .then(() => {
          if (disposed || !realtime) return;
          channel = realtime
            .channel(`admin-attendance-${profileId}-${++nextSubscription}`)
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'time_entries' },
              update,
            )
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'breaks' },
              update,
            )
            .subscribe((status) => {
              if (disposed) return;
              if (status === 'SUBSCRIBED') {
                setLive('live');
                update(); // Reconcile changes that occurred while connecting.
              } else if (
                status === 'CHANNEL_ERROR' ||
                status === 'TIMED_OUT' ||
                status === 'CLOSED'
              ) {
                setLive('polling');
              }
            });
        })
        .catch(() => {
          if (!disposed) setLive('polling');
        });
    } else setLive('polling');
    return () => {
      disposed = true;
      window.clearTimeout(debounce);
      if (realtime && channel) void realtime.removeChannel(channel);
    };
  }, [signedIn, profileId, tab]);
  useEffect(() => {
    if (!signedIn || !hasProfile || tab !== 'overview') return;
    const update = () => {
      if (!document.hidden) setRevision((x) => x + 1);
    };
    const timer =
      live === 'polling' ? window.setInterval(update, 60_000) : undefined;
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [signedIn, hasProfile, tab, live]);
  if (!session) return <SignIn onSignIn={logIn} notice={authNotice} />;
  if (!profile)
    return (
      <main className="restore-session">
        <Logo />
        {authError ? (
          <Failure
            error={authError}
            onRetry={() => {
              setAuthError('');
              setAuthAttempt((x) => x + 1);
            }}
          />
        ) : (
          <Skeleton rows={3} />
        )}
        <button
          type="button"
          className="btn btn-neutral"
          onClick={() => logOut()}
        >
          Return to sign in
        </button>
      </main>
    );

  const workspace = {
    request: client.request,
    revision,
    informed: (message: string) => setNotice({ kind: 'ok', text: message }),
    changed: (message: string) => {
      setRevision((x) => x + 1);
      setNotice({ kind: 'ok', text: message });
    },
    failed: (message: string) => setNotice({ kind: 'error', text: message }),
  };
  return (
    <div className="workspace">
      <button
        type="button"
        className="skip-link"
        onClick={() => {
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </button>
      <aside className="sidebar">
        <div className="side-top">
          <Logo />
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="nav-links" aria-label="Main navigation">
          {config.map(({ id, label, Icon }) => (
            <button
              type="button"
              key={id}
              className={'nav-link ' + (id === tab ? 'nav-selected' : '')}
              aria-label={label}
              aria-current={id === tab ? 'page' : undefined}
              onClick={() => navigate(id)}
            >
              <Icon size={19} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="side-footer">
          <div className="sidebar-meta">
            <span className="live-dot" />
            <div>
              <strong>OrderKing Egypt</strong>
              <small>Cairo workspace</small>
            </div>
          </div>
          <button
            type="button"
            className="nav-link sign-out"
            aria-label="Sign out"
            onClick={() => logOut()}
          >
            <LogOut size={18} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>
      <div className="workspace-body">
        <div className="topbar">
          <div className="topbar-label">
            <span>WORKSPACE</span>
            <b>/</b>
            <strong>{config.find((x) => x.id === tab)?.label}</strong>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="icon-btn theme-btn"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={
                theme === 'dark'
                  ? 'Switch to light mode'
                  : 'Switch to dark mode'
              }
              aria-label={
                theme === 'dark'
                  ? 'Switch to light mode'
                  : 'Switch to dark mode'
              }
            >
              {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <div className="topbar-person">
              <Avatar name={profile.name} url={profile.avatar_url} />
              <div>
                <strong>{profile.name}</strong>
                <small>{profile.role}</small>
              </div>
            </div>
          </div>
        </div>
        <main className="page" id="main-content" tabIndex={-1}>
          {tab === 'overview' && (
            <Overview
              {...workspace}
              live={live}
              goEntries={() => navigate('entries')}
              goReports={() => navigate('planner', 'reports')}
            />
          )}
          {tab === 'entries' && <Entries {...workspace} />}
          {tab === 'planner' && (
            <>
              <PageHeader
                eyebrow="OPERATIONS · PLANNING"
                title="Shifts & reports"
                detail="Plan the coming week and compare attendance over time."
              />
              <nav className="subnav" aria-label="Planning and reports">
                <button
                  type="button"
                  aria-current={sub === 'planner' ? 'page' : undefined}
                  onClick={() => navigate('planner')}
                >
                  <CalendarRange size={17} />
                  Shift planner
                </button>
                <button
                  type="button"
                  aria-current={sub === 'reports' ? 'page' : undefined}
                  onClick={() => navigate('planner', 'reports')}
                >
                  <BarChart3 size={17} />
                  Reports
                </button>
              </nav>
              {sub === 'planner' ? (
                <Planner {...workspace} />
              ) : (
                <Reports {...workspace} />
              )}
            </>
          )}
          <footer className="workspace-footer">
            <span>ORDERKING / TIME TRACKER</span>
            <span>All times in Africa/Cairo</span>
          </footer>
        </main>
      </div>
      <Toast notice={notice} onClose={closeToast} />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { useNetworkState } from 'expo-network';
import { AuthScreen } from './src/Auth';
import { WorkspaceTabs } from './src/WorkspaceTabs';
import type { Tab } from './src/workspace-tabs.types';
import { ClockScreen, type ClockSnapshot } from './src/screens/ClockScreen';
import { ShiftsScreen } from './src/screens/ShiftsScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import {
  createApiClient,
  isSessionError,
  messageOf,
  refreshApiSession,
  serverNow,
  setApiSession,
  type ApiClient,
  type Profile,
  type Session,
} from './src/api';
import { accessRefreshDelay } from './src/auth-shared';
import {
  remindersEnabled,
  setRemindersEnabled,
  supportsReminders,
  syncReminders,
} from './src/reminders';
import { readSession, storeSession } from './src/session';
import {
  Button,
  Heading,
  Notice,
  ScreenBody,
  Skeleton,
  ThemeContext,
  themes,
} from './src/ui';

type Theme = 'system' | 'light' | 'dark';
const themeKey = 'orderking.timetracker.theme.v1';

export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}
function Root() {
  const deviceTheme = useColorScheme();
  const network = useNetworkState();
  const offline =
    network.isConnected === false || network.isInternetReachable === false;
  const [theme, setTheme] = useState<Theme>('system');
  const selectedTheme =
    theme === 'system' ? (deviceTheme === 'dark' ? 'dark' : 'light') : theme;
  const p = themes[selectedTheme];
  const [session, setSession] = useState<Session | null>(null);
  const [client, setClient] = useState<ApiClient | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [tab, setTab] = useState<Tab>('clock');
  const [current, setCurrent] = useState<ClockSnapshot | null>(null);
  const [boot, setBoot] = useState(true);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [foreground, setForeground] = useState(
    () =>
      AppState.currentState !== 'background' &&
      AppState.currentState !== 'inactive',
  );
  const [reminders, setReminders] = useState(false);
  const [reminderError, setReminderError] = useState('');
  const epoch = useRef(0);
  const sessionRef = useRef<Session | null>(null);

  const endSession = useCallback((message: string | null) => {
    epoch.current++;
    sessionRef.current = null;
    setApiSession(null);
    setSession(null);
    setClient(null);
    setProfile(null);
    setCurrent(null);
    setTab('clock');
    setProfileError('');
    setProfileBusy(false);
    setNotice(message);
    setReminders(false);
    setReminderError('');
    void storeSession(null).catch(() => {
      setNotice(
        'Signed out here, but the device could not clear the saved session. Sign in again or clear the app data.',
      );
    });
    if (supportsReminders) void setRemindersEnabled(false).catch(() => {});
  }, []);
  const onExpired = useCallback(() => {
    if (sessionRef.current) endSession('Your session expired. Sign in again.');
  }, [endSession]);
  const openSession = useCallback((next: Session) => {
    const id = ++epoch.current;
    setApiSession(next, (rotated) => {
      if (id !== epoch.current) return;
      sessionRef.current = rotated;
      setSession(rotated);
      void storeSession(rotated).catch(() => {}); // Active credentials remain in memory.
    });
    sessionRef.current = next;
    setClient(createApiClient());
    setNotice(null);
    setSession(next);
    setProfile(null);
    setTab('clock');
  }, []);
  const onLogin = useCallback(
    async (next: Session) => {
      await storeSession(next);
      openSession(next);
    },
    [openSession],
  );
  const onSignOut = useCallback(
    () => endSession('You’ve signed out.'),
    [endSession],
  );

  useEffect(() => {
    let live = true;
    const initialEpoch = epoch.current;
    void readSession()
      .then((saved) => {
        if (!live || initialEpoch !== epoch.current) return;
        if (saved) openSession(saved);
        if (supportsReminders && saved)
          void remindersEnabled()
            .then((enabled) => {
              if (live && epoch.current === initialEpoch + 1)
                setReminders(enabled);
            })
            .catch(() => {});
      })
      .catch(() => {
        if (live) setNotice('Could not load the saved session. Sign in again.');
      })
      .finally(() => {
        if (live) setBoot(false);
      });
    if (Platform.OS !== 'web')
      void SecureStore.getItemAsync(themeKey)
        .then((saved) => {
          if (
            live &&
            (saved === 'dark' || saved === 'light' || saved === 'system')
          )
            setTheme(saved);
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [openSession]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) =>
      setForeground(state === 'active'),
    );
    const visibility = () =>
      setForeground(document.visibilityState !== 'hidden');
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      visibility();
      document.addEventListener('visibilitychange', visibility);
    }
    return () => {
      listener.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  useEffect(() => {
    if (!session || !foreground || offline) return;
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const check = async () => {
      if (!alive) return;
      const remaining = accessRefreshDelay(session.expires_at, serverNow());
      if (remaining > 0) {
        timer = setTimeout(
          () => void check(),
          Math.min(remaining, 2_147_000_000),
        );
        return;
      }
      try {
        await refreshApiSession(session.access_token);
      } catch (error) {
        if (!alive) return;
        if (isSessionError(error)) onExpired();
        else timer = setTimeout(() => void check(), 30_000);
      }
    };
    void check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session, foreground, offline, onExpired]);

  const getProfile = useCallback(async () => {
    if (!client) return;
    const id = epoch.current;
    setProfileBusy(true);
    setProfileError('');
    try {
      const data = await client.request<Profile>('/auth/me');
      if (id === epoch.current) setProfile(data);
    } catch (err) {
      if (id !== epoch.current) return;
      if (isSessionError(err)) onExpired();
      else setProfileError(messageOf(err));
    } finally {
      if (id === epoch.current) setProfileBusy(false);
    }
  }, [client, onExpired]);
  useEffect(() => {
    if (client && !profile) void getProfile();
  }, [client, profile, getProfile]);

  useEffect(() => {
    if (!supportsReminders || !profile || !current || !foreground || !reminders)
      return;
    let live = true;
    const id = epoch.current;
    void syncReminders(reminders, current.shifts, current.entry, current.rules)
      .then((actual) => {
        if (!live || id !== epoch.current) return;
        setReminders(actual);
        setReminderError(
          actual ? '' : 'Notifications are off in your device settings.',
        );
      })
      .catch(() => {
        if (live && id === epoch.current)
          setReminderError(
            'Could not schedule reminders. Check device notification settings and try again.',
          );
      });
    return () => {
      live = false;
    };
  }, [current, profile, reminders, foreground]);

  async function updateReminders(enabled: boolean) {
    setReminderError('');
    const id = epoch.current;
    try {
      const actual = await setRemindersEnabled(enabled);
      if (id !== epoch.current) return false;
      setReminders(actual);
      if (enabled && !actual)
        setReminderError(
          'Allow notifications in your device settings before enabling reminders.',
        );
      return actual;
    } catch {
      if (id === epoch.current)
        setReminderError('Could not update reminders. Try again.');
      return false;
    }
  }
  const updateTheme = (next: Theme) => {
    setTheme(next);
    if (Platform.OS !== 'web')
      void SecureStore.setItemAsync(themeKey, next).catch(() => {});
  };
  return (
    <ThemeContext.Provider value={p}>
      <SafeAreaView
        style={{ flex: 1, backgroundColor: p.bg }}
        edges={
          Platform.OS === 'ios' && session && profile && !boot
            ? ['top', 'left', 'right']
            : ['top', 'bottom', 'left', 'right']
        }
      >
        <StatusBar style={selectedTheme === 'dark' ? 'light' : 'dark'} />
        {boot ? (
          <ScreenBody>
            <Heading headline="Time Tracker" />
            <Skeleton label="Checking session" />
          </ScreenBody>
        ) : !session ? (
          <AuthScreen onLogin={onLogin} sessionNotice={notice} />
        ) : !profile || !client ? (
          <ScreenBody>
            <Heading
              headline="Your workspace"
              subtitle="Loading your employee profile."
            />
            {profileBusy || !profileError ? (
              <Skeleton label="Loading employee profile" />
            ) : (
              <Notice
                message={profileError}
                onRetry={() => void getProfile()}
              />
            )}
            <Button label="Sign out" variant="line" onPress={onSignOut} />
          </ScreenBody>
        ) : (
          <>
            {offline ? (
              <View
                accessibilityLiveRegion="polite"
                style={{ paddingHorizontal: 16, paddingTop: 8 }}
              >
                <Notice
                  message="You’re offline. Previously loaded data can still be viewed. Clock actions need a connection."
                  tone="warn"
                />
              </View>
            ) : null}
            <WorkspaceTabs
              selected={tab}
              onSelect={setTab}
              screens={{
                clock: (
                  <ClockScreen
                    client={client}
                    offline={offline}
                    active={foreground && tab === 'clock'}
                    profile={profile}
                    onSnapshot={setCurrent}
                    onExpired={onExpired}
                    onShiftList={() => setTab('shifts')}
                    onHistory={() => setTab('history')}
                  />
                ),
                shifts: (
                  <ShiftsScreen
                    client={client}
                    offline={offline}
                    active={foreground && tab === 'shifts'}
                    onExpired={onExpired}
                  />
                ),
                history: (
                  <HistoryScreen
                    client={client}
                    offline={offline}
                    active={foreground && tab === 'history'}
                    onExpired={onExpired}
                  />
                ),
                profile: (
                  <ProfileScreen
                    client={client}
                    offline={offline}
                    active={foreground && tab === 'profile'}
                    profile={profile}
                    onExpired={onExpired}
                    onProfile={setProfile}
                    onSignOut={onSignOut}
                    theme={theme}
                    onTheme={updateTheme}
                    reminders={reminders}
                    onReminders={updateReminders}
                    reminderError={reminderError}
                  />
                ),
              }}
            />
          </>
        )}
      </SafeAreaView>
    </ThemeContext.Provider>
  );
}

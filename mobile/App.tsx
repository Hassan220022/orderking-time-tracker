import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { useNetworkState } from 'expo-network';
import { AuthScreen } from './src/Auth';
import {
  ClockScreen,
  HistoryScreen,
  ProfileScreen,
  ScreenBody,
  ShiftsScreen,
  type ClockSnapshot,
} from './src/Screens';
import {
  api,
  isActiveApiSession,
  isSessionError,
  messageOf,
  refreshApiSession,
  serverNow,
  setApiSession,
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
  Icon,
  Notice,
  Skeleton,
  ThemeContext,
  styles,
  themes,
  usePalette,
  type IconName,
} from './src/ui';

type Tab = 'clock' | 'shifts' | 'history' | 'profile';
type Theme = 'system' | 'light' | 'dark';
const tabs: { key: Tab; label: string; icon: IconName; active: IconName }[] = [
  { key: 'clock', label: 'Clock', icon: 'time-outline', active: 'time' },
  {
    key: 'shifts',
    label: 'Shifts',
    icon: 'calendar-outline',
    active: 'calendar',
  },
  { key: 'history', label: 'History', icon: 'list-outline', active: 'list' },
  {
    key: 'profile',
    label: 'Profile',
    icon: 'person-outline',
    active: 'person',
  },
];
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

  const endSession = useCallback((message: string | null) => {
    epoch.current++;
    setApiSession(null);
    setSession(null);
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
    if (session && isActiveApiSession(session.access_token))
      endSession('Your session expired. Sign in again.');
  }, [session, endSession]);
  const openSession = useCallback((next: Session) => {
    const id = ++epoch.current;
    setApiSession(next, (rotated) => {
      if (id !== epoch.current) return;
      setSession(rotated);
      void storeSession(rotated).catch(() => {}); // Active credentials remain in memory.
    });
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
    if (!session) return;
    const id = epoch.current;
    setProfileBusy(true);
    setProfileError('');
    try {
      const data = await api<Profile>('/auth/me', {
        token: session.access_token,
      });
      if (id === epoch.current) setProfile(data);
    } catch (err) {
      if (id !== epoch.current) return;
      if (isSessionError(err)) onExpired();
      else setProfileError(messageOf(err));
    } finally {
      if (id === epoch.current) setProfileBusy(false);
    }
  }, [session, onExpired]);
  useEffect(() => {
    void getProfile();
  }, [getProfile]);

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
        edges={['top', 'bottom', 'left', 'right']}
      >
        <StatusBar style={selectedTheme === 'dark' ? 'light' : 'dark'} />
        {boot ? (
          <ScreenBody>
            <Heading headline="Time Tracker" />
            <Skeleton label="Checking session" />
          </ScreenBody>
        ) : !session ? (
          <AuthScreen onLogin={onLogin} sessionNotice={notice} />
        ) : !profile ? (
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
            <TabPane selected={tab === 'clock'}>
              <ClockScreen
                token={session.access_token}
                offline={offline}
                active={foreground && tab === 'clock'}
                profile={profile}
                onSnapshot={setCurrent}
                onExpired={onExpired}
                onShiftList={() => setTab('shifts')}
                onHistory={() => setTab('history')}
              />
            </TabPane>
            <TabPane selected={tab === 'shifts'}>
              <ShiftsScreen
                token={session.access_token}
                offline={offline}
                active={foreground && tab === 'shifts'}
                onExpired={onExpired}
              />
            </TabPane>
            <TabPane selected={tab === 'history'}>
              <HistoryScreen
                token={session.access_token}
                offline={offline}
                active={foreground && tab === 'history'}
                onExpired={onExpired}
              />
            </TabPane>
            <TabPane selected={tab === 'profile'}>
              <ProfileScreen
                token={session.access_token}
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
            </TabPane>
            <TabBar selected={tab} onSelect={setTab} />
          </>
        )}
      </SafeAreaView>
    </ThemeContext.Provider>
  );
}

function TabPane({
  selected,
  children,
}: {
  selected: boolean;
  children: React.ReactNode;
}) {
  return (
    <View
      style={{ flex: 1, display: selected ? 'flex' : 'none' }}
      accessibilityElementsHidden={!selected}
      importantForAccessibility={selected ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  );
}

function TabBar({
  selected,
  onSelect,
}: {
  selected: Tab;
  onSelect: (tab: Tab) => void;
}) {
  const p = usePalette();
  return (
    <View
      style={{
        backgroundColor: p.surface,
        borderTopWidth: 1,
        borderColor: p.border,
        alignItems: 'center',
        paddingHorizontal: 7,
      }}
      accessibilityRole="tablist"
    >
      <View
        style={{
          width: '100%',
          maxWidth: 580,
          flexDirection: 'row',
          paddingVertical: 6,
        }}
      >
        {tabs.map((tab) => {
          const active = selected === tab.key;
          return (
            <Pressable
              key={tab.key}
              testID={`tab-${tab.key}`}
              accessibilityLabel={tab.label}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onSelect(tab.key)}
              style={({ pressed }) => ({
                minHeight: 54,
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <View
                style={[
                  styles.iconCircle,
                  {
                    width: 39,
                    height: 26,
                    borderRadius: 15,
                    backgroundColor: active ? p.soft : 'transparent',
                  },
                ]}
              >
                <Icon
                  name={active ? tab.active : tab.icon}
                  color={active ? p.forest : p.subtle}
                  size={18}
                />
              </View>
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: active ? '800' : '600',
                  color: active ? p.forest : p.subtle,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

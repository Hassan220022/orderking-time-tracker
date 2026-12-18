import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import {
  api,
  ApiError,
  businessZone,
  isSessionError,
  messageOf,
  serverNow,
  type Current,
  type Entry,
  type EntryPage,
  type Items,
  type Profile,
  type Rule,
  type Shift,
} from './api';
import {
  addDays,
  breakSeconds,
  dateLong,
  dayKey,
  displayDay,
  displayTime,
  duration,
  formatTimer,
  neededBreak,
  netSeconds,
  secondsSince,
  weekStart,
  dayStart,
  workedInWindow,
} from './clock';
import { useLoad } from './load';
import {
  Button,
  Card,
  Chip,
  Empty,
  Heading,
  Icon,
  LabelValue,
  Notice,
  Pill,
  SectionTitle,
  Skeleton,
  Small,
  styles,
  usePalette,
} from './ui';
import { supportsReminders, type setRemindersEnabled } from './reminders';

export type ScreenProps = {
  token: string;
  onExpired: () => void;
  active: boolean;
  offline: boolean;
};
type BodyProps = {
  children: React.ReactNode;
  refresh?: () => void;
  refreshing?: boolean;
};
export function ScreenBody({
  children,
  refresh,
  refreshing = false,
}: BodyProps) {
  const p = usePalette();
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 18,
        // The iOS 26 tab bar floats over the scroll view; keep the last row
        // scrollable clear of the glass bar and home indicator.
        paddingBottom: Platform.OS === 'ios' ? 101 : 18,
      }}
      refreshControl={
        refresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={p.forest}
            colors={[p.forest]}
          />
        ) : undefined
      }
    >
      <View style={{ width: '100%', maxWidth: 580, gap: 15 }}>{children}</View>
    </ScrollView>
  );
}

export type ClockSnapshot = {
  entry: Entry | null;
  todayShifts: Shift[];
  shifts: Shift[];
  rules: Rule[];
  todayEntries: Entry[];
};
export function ClockScreen({
  token,
  onExpired,
  active,
  offline,
  profile,
  onSnapshot,
  onShiftList,
  onHistory,
}: ScreenProps & {
  profile: Profile;
  onSnapshot: (value: ClockSnapshot) => void;
  onShiftList: () => void;
  onHistory: () => void;
}) {
  const p = usePalette();
  const [now, setNow] = useState(serverNow);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [actionWarning, setActionWarning] = useState(false);
  const [actionReadRequired, setActionReadRequired] = useState(false);
  const [confirmClockOut, setConfirmClockOut] = useState(false);
  const [today, setToday] = useState(() => dayKey(serverNow()));
  const locking = useRef(false);
  useEffect(() => {
    if (!active) {
      setConfirmClockOut(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const instant = serverNow();
      const date = dayKey(instant);
      setToday(date);
      setNow(instant);
      // Off the clock, only wake at the business-date boundary.
      timer = setTimeout(
        tick,
        Math.max(100, dayStart(addDays(date, 1)) - instant + 20),
      );
    };
    tick();
    return () => clearTimeout(timer);
  }, [active]);
  const load = useCallback(async () => {
    const [current, shifts, rules, entries] = await Promise.all([
      api<Current>('/time-entries/current', { token }),
      api<Items<Shift>>(
        `/shifts/my?from=${addDays(today, -1)}&to=${addDays(today, 7)}`,
        { token },
      ),
      api<Items<Rule>>('/break-rules', { token }),
      api<EntryPage>(
        `/time-entries/my?page=1&limit=50&from=${today}&to=${today}&overlaps=true`,
        { token },
      ),
    ]);
    const sorted = shifts.items
      .filter((s) => s.status !== 'cancelled')
      .sort(
        (a, b) => Date.parse(a.planned_start) - Date.parse(b.planned_start),
      );
    const snapshot = {
      entry: current.entry,
      todayShifts: sorted.filter(
        (s) =>
          dayKey(s.planned_start) === today ||
          (dayKey(s.planned_start) < today && dayKey(s.planned_end) >= today),
      ),
      shifts: sorted,
      rules: rules.items,
      todayEntries: entries.items,
    };
    return snapshot;
  }, [token, today]);
  const state = useLoad(load, onExpired, active && !offline, today);
  const [lastSnapshot, setLastSnapshot] = useState<ClockSnapshot | null>(null);
  useEffect(() => {
    if (!state.data) return;
    setLastSnapshot(state.data);
    setActionReadRequired(false);
    onSnapshot(state.data);
  }, [state.data, onSnapshot]);
  const data = state.data ?? lastSnapshot;
  const entry = data?.entry;
  const running = Boolean(entry);
  useEffect(() => {
    if (!active || !running) return;
    setNow(serverNow());
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(timer);
  }, [active, running]);
  const window = useMemo(
    () => [dayStart(today), dayStart(addDays(today, 1))] as const,
    [today],
  );
  const runningBreak = entry?.breaks.find((b) => !b.end_at);
  const worked = entry ? netSeconds(entry.clock_in, entry.breaks, now) : 0;
  const taken = entry ? breakSeconds(entry.breaks, now) : 0;
  const due = entry
    ? neededBreak(
        data?.rules ?? [],
        Math.floor(worked / 60),
        Math.floor(taken / 60),
      )
    : 0;
  const shift =
    data?.todayShifts.find((s) => entry?.shift_id === s.id) ??
    data?.todayShifts.find(
      (s) =>
        Date.parse(s.planned_start) <= now && now < Date.parse(s.planned_end),
    ) ??
    data?.todayShifts.find((s) => Date.parse(s.planned_start) > now) ??
    data?.todayShifts[0];
  const workToday = (e: Entry) =>
    workedInWindow(e.clock_in, e.clock_out, e.breaks, ...window, now);
  const closed = (data?.todayEntries ?? []).filter((e) => e.clock_out);
  const doneMs = closed.reduce((total, e) => total + workToday(e), 0);
  const doneMinutes = Math.floor(doneMs / 60_000);
  const name = profile.name.trim().split(/\s+/)[0] || 'there';
  const locked =
    offline ||
    busy ||
    state.refreshing ||
    !state.data ||
    actionReadRequired ||
    Boolean(state.error);
  const todaysActual = duration(
    Math.floor(
      (doneMs +
        (entry && !entry.clock_out && !closed.some((e) => e.id === entry.id)
          ? workToday(entry)
          : 0)) /
        60_000,
    ),
  );
  async function mutate(
    path: string,
    method: 'POST' | 'PATCH',
    success: string,
  ) {
    if (locking.current || locked) return;
    locking.current = true;
    setBusy(true);
    setActionError('');
    setActionSuccess('');
    setActionWarning(false);
    let refresh = false;
    try {
      const result = await api<{ entry: Entry }>(path, { method, token });
      refresh = true;
      const warning = result.entry.clock_out && result.entry.break_warning;
      setActionWarning(Boolean(warning));
      setActionSuccess(
        warning
          ? typeof warning === 'string'
            ? warning
            : `${success} The required break was not met.`
          : success,
      );
    } catch (err) {
      if (isSessionError(err)) {
        onExpired();
        return;
      }
      // A transport failure could follow a committed mutation. Read, never replay.
      refresh = err instanceof ApiError && err.status === 0;
      if (refresh) setActionReadRequired(true);
      setActionError(messageOf(err));
    } finally {
      try {
        if (refresh) await state.refresh(true);
      } finally {
        locking.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <ScreenBody
      refresh={() => {
        if (!busy) void state.refresh();
      }}
      refreshing={state.refreshing}
    >
      <View style={styles.between}>
        <View style={{ flex: 1 }}>
          <Heading
            headline={`Hello, ${name}`}
            subtitle={dateLong(now)}
            eyebrow="EMPLOYEE TIME CLOCK"
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh clock"
          disabled={busy || state.refreshing}
          onPress={() => void state.refresh()}
          style={[
            styles.iconCircle,
            { backgroundColor: p.soft, width: 46, height: 46 },
          ]}
        >
          <Icon name="refresh-outline" color={p.forest} />
        </Pressable>
      </View>
      {state.error ? (
        <Notice message={state.error} onRetry={() => void state.refresh()} />
      ) : null}
      {actionError ? (
        <Notice
          message={actionError}
          onRetry={actionReadRequired ? () => void state.refresh() : undefined}
        />
      ) : null}
      {actionSuccess ? (
        <Notice
          message={actionSuccess}
          tone={actionWarning ? 'warn' : 'info'}
        />
      ) : null}
      {!data && state.initial ? (
        <Skeleton label="Loading time clock" />
      ) : data ? (
        <>
          <View
            style={[
              styles.card,
              {
                padding: 20,
                gap: 16,
                backgroundColor: p.moss,
                borderColor: p.moss,
              },
            ]}
          >
            <View style={styles.between}>
              <Text style={[styles.eyebrow, { color: '#C1D8C8' }]}>
                CURRENT SESSION
              </Text>
              <View
                style={[
                  styles.chip,
                  {
                    backgroundColor: runningBreak
                      ? '#F5CF94'
                      : entry
                        ? p.mint
                        : '#31594B',
                  },
                ]}
              >
                <Text
                  style={{
                    color: entry ? p.moss : '#FFFFFF',
                    fontWeight: '800',
                    fontSize: 12,
                  }}
                >
                  {runningBreak
                    ? 'On break'
                    : entry
                      ? 'Clocked in'
                      : 'Off the clock'}
                </Text>
              </View>
            </View>
            <View style={{ gap: 4, paddingVertical: 5 }}>
              <Text
                testID="work-timer"
                style={{
                  fontWeight: '700',
                  color: '#FFFFFF',
                  fontSize: 47,
                  letterSpacing: -2,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {formatTimer(worked)}
              </Text>
              <Text style={{ color: '#C1D8C8', fontSize: 13 }}>
                {entry
                  ? `Started at ${displayTime(entry.clock_in)} · excludes breaks`
                  : 'Your work timer starts when you clock in.'}
              </Text>
            </View>
            {runningBreak ? (
              <View
                style={[
                  styles.between,
                  { padding: 12, backgroundColor: '#31594B', borderRadius: 11 },
                ]}
              >
                <View style={styles.row}>
                  <Icon name="cafe-outline" color="#F5CF94" size={16} />
                  <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
                    Break timer
                  </Text>
                </View>
                <Text
                  testID="break-timer"
                  style={{
                    color: '#FFFFFF',
                    fontSize: 18,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {formatTimer(secondsSince(runningBreak.start_at, now))}
                </Text>
              </View>
            ) : null}
            <Button
              label={entry ? 'Clock out' : 'Clock in'}
              variant="light"
              icon={entry ? 'log-out-outline' : 'play-outline'}
              busy={busy}
              disabled={locked || Boolean(runningBreak)}
              testID="clock-toggle"
              onPress={() =>
                entry
                  ? setConfirmClockOut(true)
                  : void mutate('/time-entries/clock-in', 'POST', 'Clocked in.')
              }
            />
            {confirmClockOut && entry ? (
              <View accessibilityLabel="Confirm clock out" style={{ gap: 4 }}>
                <Text style={{ color: '#FFFFFF' }}>
                  End this shift and send it for review?
                </Text>
                <Button
                  label="Confirm clock out"
                  variant="light"
                  disabled={locked || Boolean(runningBreak)}
                  onPress={() => {
                    setConfirmClockOut(false);
                    void mutate(
                      '/time-entries/clock-out',
                      'POST',
                      'Clocked out. Your entry is ready for review.',
                    );
                  }}
                />
                <Button
                  label="Keep working"
                  variant="light"
                  onPress={() => setConfirmClockOut(false)}
                />
              </View>
            ) : null}
            {entry ? (
              <Button
                label={runningBreak ? 'End break' : 'Start break'}
                icon="cafe-outline"
                variant="light"
                disabled={locked || confirmClockOut}
                testID="break-toggle"
                onPress={() =>
                  void (runningBreak
                    ? mutate(
                        `/breaks/${runningBreak.id}/end`,
                        'PATCH',
                        'Break ended.',
                      )
                    : mutate(
                        `/time-entries/${entry.id}/breaks`,
                        'POST',
                        'Break started.',
                      ))
                }
              />
            ) : null}
            {runningBreak ? (
              <Text style={{ color: '#C1D8C8', fontSize: 12 }}>
                End the break before clocking out.
              </Text>
            ) : null}
          </View>
          <Card>
            <SectionTitle right={<Chip label="Today" />}>
              Planned vs. actual
            </SectionTitle>
            <View style={{ flexDirection: 'row', gap: 14 }}>
              <LabelValue
                label="Planned shift"
                icon="calendar-outline"
                value={
                  shift
                    ? `${displayTime(shift.planned_start)} – ${displayTime(shift.planned_end)}`
                    : 'Not scheduled'
                }
              />
              <LabelValue
                label="Actual work"
                icon="timer-outline"
                value={todaysActual}
              />
            </View>
            {shift?.location ? <Small>{shift.location}</Small> : null}
            {!shift ? (
              <Button
                label="View planned shifts"
                variant="ghost"
                icon="calendar-outline"
                onPress={onShiftList}
              />
            ) : null}
          </Card>
          <Card>
            <SectionTitle
              right={<Icon name="cafe-outline" color={p.forest} size={18} />}
            >
              Break policy
            </SectionTitle>
            {data.rules.length ? (
              data.rules.map((rule) => (
                <Small key={rule.id}>
                  {duration(rule.required_break_minutes)} of break time required
                  at {duration(rule.min_work_minutes)} worked.
                </Small>
              ))
            ) : (
              <Small>No break policy has been configured.</Small>
            )}
            {entry ? (
              <Small>
                Breaks taken this session: {duration(Math.floor(taken / 60))}
              </Small>
            ) : null}
            {due > 0 ? (
              <Notice
                tone="warn"
                message={`Break due. You still need ${duration(due)} of break time for this shift.`}
              />
            ) : null}
          </Card>
          {!entry && doneMinutes > 0 ? (
            <Button
              label="Review today’s entries"
              variant="line"
              onPress={onHistory}
            />
          ) : null}
        </>
      ) : null}
    </ScreenBody>
  );
}

export function ShiftsScreen({
  token,
  onExpired,
  active,
  offline,
}: ScreenProps) {
  const p = usePalette();
  const [start, setStart] = useState(() => weekStart(dayKey(serverNow())));
  const end = addDays(start, 6);
  const load = useCallback(
    async () =>
      api<Items<Shift>>(`/shifts/my?from=${start}&to=${end}`, { token }),
    [token, start, end],
  );
  const state = useLoad(load, onExpired, active && !offline, start);
  const dates = `${displayDay(start)} to ${displayDay(end, start.slice(0, 4) !== end.slice(0, 4))}`;
  return (
    <ScreenBody
      refresh={() => void state.refresh()}
      refreshing={state.refreshing}
    >
      <Heading
        headline="Planned shifts"
        subtitle="See when and where you’re scheduled to work."
        eyebrow="YOUR SCHEDULE"
      />
      <Card>
        <SectionTitle>Week of {displayDay(start)}</SectionTitle>
        <Small>{dates}</Small>
        <View style={{ flexDirection: 'row', gap: 7 }}>
          <Pill
            label="Previous week"
            active={false}
            onPress={() => setStart(addDays(start, -7))}
          />
          <Pill
            label="Next week"
            active={false}
            onPress={() => setStart(addDays(start, 7))}
          />
        </View>
      </Card>
      {state.error ? (
        <Notice message={state.error} onRetry={() => void state.refresh()} />
      ) : null}
      {state.initial ? (
        <Skeleton label="Loading planned shifts" />
      ) : state.data ? (
        state.data.items.length ? (
          [...state.data.items]
            .sort(
              (a, b) =>
                Date.parse(a.planned_start) - Date.parse(b.planned_start),
            )
            .map((shift) => (
              <Card key={shift.id}>
                <View style={styles.between}>
                  <View
                    style={[styles.iconCircle, { backgroundColor: p.soft }]}
                  >
                    <Icon name="calendar-outline" color={p.forest} />
                  </View>
                  <Chip
                    label={
                      shift.status === 'cancelled'
                        ? 'Cancelled'
                        : dayKey(shift.planned_start) === dayKey(serverNow())
                          ? 'Today'
                          : 'Scheduled'
                    }
                    tone={shift.status === 'cancelled' ? 'warm' : 'good'}
                  />
                </View>
                <SectionTitle>
                  {displayDay(dayKey(shift.planned_start))}
                </SectionTitle>
                <Small>
                  {displayTime(shift.planned_start)} to{' '}
                  {displayTime(shift.planned_end)}
                  {dayKey(shift.planned_start) !== dayKey(shift.planned_end)
                    ? ` · ends ${displayDay(dayKey(shift.planned_end))}`
                    : ''}
                </Small>
                <View style={styles.row}>
                  <Icon name="location-outline" color={p.forest} size={17} />
                  <Small>{shift.location || 'No location specified'}</Small>
                </View>
              </Card>
            ))
        ) : (
          <Empty
            icon="calendar-clear-outline"
            title="No shifts this week"
            description="When your manager schedules a shift, it’ll show up here."
          />
        )
      ) : null}
    </ScreenBody>
  );
}

export function HistoryScreen({
  token,
  onExpired,
  active,
  offline,
}: ScreenProps) {
  const p = usePalette();
  const [day, setDay] = useState(() => dayKey(serverNow()));
  const [range, setRange] = useState<'day' | 'week'>('week');
  const [page, setPage] = useState(1);
  const start = range === 'day' ? day : weekStart(day);
  const end = range === 'day' ? start : addDays(start, 6);
  const load = useCallback(
    async () =>
      api<EntryPage>(
        `/time-entries/my?page=${page}&limit=10&from=${start}&to=${end}`,
        { token },
      ),
    [token, page, start, end],
  );
  const state = useLoad(
    load,
    onExpired,
    active && !offline,
    `${range}:${start}:${page}`,
  );
  const select = (next: 'day' | 'week') => {
    setRange(next);
    setPage(1);
  };
  const move = (delta: number) => {
    setDay(addDays(day, delta * (range === 'day' ? 1 : 7)));
    setPage(1);
  };
  return (
    <ScreenBody
      refresh={() => void state.refresh()}
      refreshing={state.refreshing}
    >
      <Heading
        headline="Time history"
        subtitle="Revisit your hours, overtime and review status."
        eyebrow="YOUR TIME ENTRIES"
      />
      <Card>
        <View style={styles.row}>
          <Pill
            label="Day"
            active={range === 'day'}
            onPress={() => select('day')}
          />
          <Pill
            label="Week"
            active={range === 'week'}
            onPress={() => select('week')}
          />
        </View>
        <SectionTitle>
          {range === 'day'
            ? displayDay(start, true)
            : `${displayDay(start)} to ${displayDay(end)}`}
        </SectionTitle>
        <View style={{ flexDirection: 'row', gap: 7 }}>
          <Pill
            label={`Previous ${range}`}
            active={false}
            onPress={() => move(-1)}
          />
          <Pill
            label={`Next ${range}`}
            active={false}
            onPress={() => move(1)}
          />
        </View>
      </Card>
      {state.error ? (
        <Notice message={state.error} onRetry={() => void state.refresh()} />
      ) : null}
      {state.initial ? (
        <Skeleton label="Loading time history" />
      ) : state.data ? (
        state.data.items.length ? (
          <>
            {state.data.items.map((entry) => (
              <Card key={entry.id}>
                <SectionTitle
                  right={
                    <Chip
                      label={
                        entry.status.charAt(0).toUpperCase() +
                        entry.status.slice(1)
                      }
                      tone={
                        entry.status === 'approved'
                          ? 'good'
                          : entry.status === 'corrected'
                            ? 'blue'
                            : 'warm'
                      }
                    />
                  }
                >
                  {displayDay(dayKey(entry.clock_in))}
                </SectionTitle>
                <Small>
                  {displayTime(entry.clock_in)} to{' '}
                  {entry.clock_out
                    ? displayTime(entry.clock_out)
                    : 'still clocked in'}
                  {entry.clock_out &&
                  dayKey(entry.clock_in) !== dayKey(entry.clock_out)
                    ? ` · ends ${displayDay(dayKey(entry.clock_out))}`
                    : ''}
                </Small>
                <View style={{ flexDirection: 'row', gap: 13 }}>
                  <LabelValue
                    label="Hours worked"
                    value={
                      entry.clock_out
                        ? duration(entry.worked_minutes)
                        : 'In progress'
                    }
                  />
                  <LabelValue
                    label="Overtime"
                    value={
                      entry.clock_out ? duration(entry.overtime_minutes) : '—'
                    }
                  />
                </View>
                {entry.break_warning ? (
                  <Small tone="amber">
                    {typeof entry.break_warning === 'string'
                      ? entry.break_warning
                      : 'Required break was not met.'}
                  </Small>
                ) : null}
                {entry.correction_note ? (
                  <View
                    style={[styles.notice, { backgroundColor: p.softBlue }]}
                  >
                    <Text style={{ color: p.blue, lineHeight: 20 }}>
                      Correction: {entry.correction_note}
                    </Text>
                  </View>
                ) : null}
              </Card>
            ))}
            {state.data.total > state.data.limit ? (
              <Card>
                <Small>
                  Page {page} of{' '}
                  {Math.ceil(state.data.total / state.data.limit)}
                </Small>
                <View style={styles.row}>
                  {page > 1 ? (
                    <Pill
                      label="Previous page"
                      active={false}
                      onPress={() => setPage(page - 1)}
                    />
                  ) : null}
                  {page * state.data.limit < state.data.total ? (
                    <Pill
                      label="Next page"
                      active={false}
                      onPress={() => setPage(page + 1)}
                    />
                  ) : null}
                </View>
              </Card>
            ) : null}
          </>
        ) : (
          <Empty
            icon="receipt-outline"
            title="No time entries here"
            description="Choose another date range or clock in to start tracking time."
          />
        )
      ) : null}
    </ScreenBody>
  );
}

export function ProfileScreen({
  token,
  onExpired,
  active,
  offline,
  profile,
  onProfile,
  onSignOut,
  theme,
  onTheme,
  reminders,
  onReminders,
  reminderError,
}: ScreenProps & {
  profile: Profile;
  onProfile: (updated: Profile) => void;
  onSignOut: () => void;
  theme: 'system' | 'light' | 'dark';
  onTheme: (t: 'system' | 'light' | 'dark') => void;
  reminders: boolean;
  onReminders: (enabled: boolean) => ReturnType<typeof setRemindersEnabled>;
  reminderError: string;
}) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const [savingReminders, setSavingReminders] = useState(false);
  const [message, setMessage] = useState('');
  const [avatarError, setAvatarError] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const pickingAvatar = useRef(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  useEffect(() => setAvatarFailed(false), [profile.avatar_url]);
  const load = useCallback(() => api<Profile>('/auth/me', { token }), [token]);
  const state = useLoad(load, onExpired, active && !offline);
  useEffect(() => {
    if (state.data) onProfile(state.data);
  }, [state.data, onProfile]);
  useEffect(() => {
    if (!active) setConfirmSignOut(false);
  }, [active]);
  async function pickAvatar() {
    if (busy || offline || pickingAvatar.current) return;
    pickingAvatar.current = true;
    setAvatarError('');
    setMessage('');
    try {
      // The web picker must be called directly in the button's click event. It is not part of the demo.
      const picker = await import('expo-image-picker');
      const result = await picker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.9,
      });
      if (result.canceled || !result.assets[0]) return;
      setBusy(true);
      const { ImageManipulator, SaveFormat } = await import(
        'expo-image-manipulator'
      );
      const context = ImageManipulator.manipulate(result.assets[0].uri);
      const img = await context.resize({ width: 384 }).renderAsync();
      const saved = await img.saveAsync({
        compress: 0.85,
        format: SaveFormat.JPEG,
        base64: true,
      });
      if (!saved.base64) throw new Error('Could not prepare this image.');
      const updated = await api<Profile>('/auth/avatar', {
        method: 'PATCH',
        token,
        body: { content_type: 'image/jpeg', data_base64: saved.base64 },
      });
      onProfile(updated);
      setMessage('Profile photo updated.');
    } catch (err) {
      if (isSessionError(err)) onExpired();
      else setAvatarError(messageOf(err));
    } finally {
      pickingAvatar.current = false;
      setBusy(false);
    }
  }
  async function toggleReminders(enabled: boolean) {
    if (savingReminders) return;
    setSavingReminders(true);
    try {
      await onReminders(enabled);
    } finally {
      setSavingReminders(false);
    }
  }
  return (
    <ScreenBody
      refresh={() => void state.refresh()}
      refreshing={state.refreshing}
    >
      <Heading
        headline="Your profile"
        eyebrow="ACCOUNT SETTINGS"
        subtitle="Manage your preferences and work profile."
      />
      {state.error ? (
        <Notice message={state.error} onRetry={() => void state.refresh()} />
      ) : null}
      {avatarError ? <Notice message={avatarError} /> : null}
      {message ? <Notice message={message} tone="info" /> : null}
      {state.initial ? (
        <Skeleton label="Loading profile" count={1} />
      ) : (
        <Card>
          <View style={[styles.row, { gap: 12 }]}>
            {profile.avatar_url && !avatarFailed ? (
              <Image
                accessibilityLabel="Profile photo"
                source={{ uri: profile.avatar_url }}
                onError={() => setAvatarFailed(true)}
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 16,
                  backgroundColor: p.soft,
                }}
              />
            ) : (
              <View
                style={[
                  styles.iconCircle,
                  { width: 52, height: 52, backgroundColor: p.soft },
                ]}
              >
                <Icon name="person-outline" color={p.forest} size={23} />
              </View>
            )}
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ color: p.text, fontSize: 18, fontWeight: '800' }}>
                {profile.name}
              </Text>
              <Small>
                {profile.role.charAt(0).toUpperCase() + profile.role.slice(1)}
              </Small>
            </View>
          </View>
          <LabelValue
            label="Weekly target"
            value={`${profile.weekly_target_hours} hours`}
            icon="speedometer-outline"
          />
          {Platform.OS !== 'web' ? (
            <Button
              label="Change profile photo"
              icon="image-outline"
              variant="line"
              busy={busy}
              disabled={offline}
              onPress={() => void pickAvatar()}
            />
          ) : null}
        </Card>
      )}
      <Card>
        <SectionTitle>Appearance</SectionTitle>
        <View style={styles.row}>
          {(['system', 'light', 'dark'] as const).map((value) => (
            <Pill
              key={value}
              label={value.charAt(0).toUpperCase() + value.slice(1)}
              active={theme === value}
              onPress={() => onTheme(value)}
            />
          ))}
        </View>
      </Card>
      {supportsReminders ? (
        <Card>
          <SectionTitle>Shift and break reminders</SectionTitle>
          <View style={styles.between}>
            <View style={{ flex: 1 }}>
              <Small>
                Get a reminder 15 minutes before an upcoming shift or when your
                next break is due.
              </Small>
            </View>
            <Switch
              accessibilityLabel="Shift and break reminders"
              disabled={savingReminders}
              onValueChange={(value) => void toggleReminders(value)}
              value={reminders}
            />
          </View>
          {reminderError ? (
            <Notice message={reminderError} tone="warn" />
          ) : null}
        </Card>
      ) : null}
      <Card>
        <SectionTitle>Work time zone</SectionTitle>
        <Small>
          Shifts and history use {businessZone.replaceAll('_', ' ')}.
        </Small>
      </Card>
      {confirmSignOut ? (
        <Card>
          <Small>
            Sign out on this device? This won’t change a running shift.
          </Small>
          <Button
            label="Confirm sign out"
            variant="danger"
            onPress={onSignOut}
            testID="confirm-sign-out"
          />
          <Button
            label="Stay signed in"
            variant="line"
            onPress={() => setConfirmSignOut(false)}
          />
        </Card>
      ) : (
        <Button
          label="Sign out"
          variant="danger"
          icon="log-out-outline"
          onPress={() => setConfirmSignOut(true)}
          testID="auth-sign-out"
        />
      )}
    </ScreenBody>
  );
}

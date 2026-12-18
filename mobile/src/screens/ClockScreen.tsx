import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  ApiError,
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
} from '../api';
import {
  addDays,
  breakSeconds,
  dateLong,
  dayKey,
  displayTime,
  duration,
  formatTimer,
  neededBreak,
  netSeconds,
  secondsSince,
  dayStart,
  workedInWindow,
} from '../clock';
import { useLoad } from '../load';
import {
  Button,
  Card,
  Chip,
  Heading,
  Icon,
  LabelValue,
  Notice,
  ScreenBody,
  SectionTitle,
  Skeleton,
  Small,
  styles,
  usePalette,
} from '../ui';
import type { ScreenProps } from './types';

export type ClockSnapshot = {
  entry: Entry | null;
  todayShifts: Shift[];
  shifts: Shift[];
  rules: Rule[];
  todayEntries: Entry[];
};
export function ClockScreen({
  client,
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
      client.request<Current>('/time-entries/current'),
      client.request<Items<Shift>>(
        `/shifts/my?from=${addDays(today, -1)}&to=${addDays(today, 7)}`,
      ),
      client.request<Items<Rule>>('/break-rules'),
      client.request<EntryPage>(
        `/time-entries/my?page=1&limit=50&from=${today}&to=${today}&overlaps=true`,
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
          (dayKey(s.planned_start) < today &&
            dayKey(Date.parse(s.planned_end) - 1) >= today),
      ),
      shifts: sorted,
      rules: rules.items,
      todayEntries: entries.items,
    };
    return snapshot;
  }, [client, today]);
  const state = useLoad(load, onExpired, active && !offline, today);
  const [lastSnapshot, setLastSnapshot] = useState<ClockSnapshot | null>(null);
  useEffect(() => {
    if (!state.data) return;
    setLastSnapshot(state.data);
    setActionReadRequired(false);
    setActionError('');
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
      const result = await client.request<{ entry: Entry }>(path, { method });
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
        if (!offline && !busy) void state.refresh();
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
          disabled={offline || busy || state.refreshing}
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
                  variant="danger"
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
                  variant="line"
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
              <Text>Planned vs. actual</Text>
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
              <Text>Break policy</Text>
            </SectionTitle>
            {data.rules.length ? (
              data.rules.map((rule) => (
                <Small key={rule.id}>
                  <Text>
                    {duration(rule.required_break_minutes)} of break time
                    required at {duration(rule.min_work_minutes)} worked.
                  </Text>
                </Small>
              ))
            ) : (
              <Small>
                <Text>No break policy has been configured.</Text>
              </Small>
            )}
            {entry ? (
              <Small>
                <Text>
                  Breaks taken this session: {duration(Math.floor(taken / 60))}
                </Text>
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

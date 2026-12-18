import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { serverNow, type EntryPage } from '../api';
import {
  addDays,
  dayKey,
  displayDay,
  displayTime,
  duration,
  weekStart,
} from '../clock';
import { useLoad } from '../load';
import {
  Card,
  Chip,
  Empty,
  Heading,
  LabelValue,
  Notice,
  Pill,
  ScreenBody,
  SectionTitle,
  Skeleton,
  Small,
  styles,
  usePalette,
} from '../ui';
import type { ScreenProps } from './types';

export function HistoryScreen({
  client,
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
      client.request<EntryPage>(
        `/time-entries/my?page=${page}&limit=10&from=${start}&to=${end}`,
      ),
    [client, page, start, end],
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
                  <Text>
                    {displayTime(entry.clock_in)} to{' '}
                    {entry.clock_out
                      ? displayTime(entry.clock_out)
                      : 'still clocked in'}
                    {entry.clock_out &&
                    dayKey(entry.clock_in) !== dayKey(entry.clock_out)
                      ? ` · ends ${displayDay(dayKey(entry.clock_out))}`
                      : ''}
                  </Text>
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
                  <Text>
                    Page {page} of{' '}
                    {Math.ceil(state.data.total / state.data.limit)}
                  </Text>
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

import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { serverNow, type Items, type Shift } from '../api';
import { addDays, dayKey, displayDay, displayTime, weekStart } from '../clock';
import { useLoad } from '../load';
import {
  Card,
  Chip,
  Empty,
  Heading,
  Icon,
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

export function ShiftsScreen({
  client,
  onExpired,
  active,
  offline,
}: ScreenProps) {
  const p = usePalette();
  const [start, setStart] = useState(() => weekStart(dayKey(serverNow())));
  const end = addDays(start, 6);
  const load = useCallback(
    async () =>
      client.request<Items<Shift>>(`/shifts/my?from=${start}&to=${end}`),
    [client, start, end],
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
        <SectionTitle>
          <Text>Week of {displayDay(start)}</Text>
        </SectionTitle>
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
                  <Text>
                    {displayTime(shift.planned_start)} to{' '}
                    {displayTime(shift.planned_end)}
                    {dayKey(shift.planned_start) !== dayKey(shift.planned_end)
                      ? ` · ends ${displayDay(dayKey(shift.planned_end))}`
                      : ''}
                  </Text>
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

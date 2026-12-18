import {
  Activity,
  ArrowRight,
  CalendarClock,
  Clock3,
  Fingerprint,
  Timer,
  TriangleAlert,
} from 'lucide-react';
import {
  type Employee,
  type Entry,
  type Page,
  type Report,
  type DashboardRequest,
  qs,
} from './api';
import { useQuery } from './query';
import {
  addDays,
  compactHours,
  dayKey,
  prettyDate,
  prettyTime,
  startWeek,
} from './time';
import { Avatar, Badge, Empty, Failure, Skeleton } from './ui';

export type LiveState = 'live' | 'connecting' | 'polling';
export function PageHeader({
  eyebrow,
  title,
  detail,
  actions,
}: {
  eyebrow: string;
  title: string;
  detail: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{detail}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
export function Overview({
  request,
  revision,
  live,
  goEntries,
  goReports,
}: {
  request: DashboardRequest;
  revision: number;
  live: LiveState;
  goEntries: () => void;
  goReports: () => void;
}) {
  const today = dayKey(),
    monday = startWeek(today),
    sunday = addDays(monday, 6);
  const report = useQuery<Report>(
    '/reports/summary' + qs({ from: monday, to: sunday, group_by: 'day' }),
    request,
    revision,
    true,
  );
  const active = useQuery<Page<Entry>>(
    '/time-entries' + qs({ open: true, page: 1, limit: 100 }),
    request,
    revision,
    true,
  );
  const people = useQuery<{ items: Employee[] }>('/employees', request, 0);
  const names = new Map((people.value?.items ?? []).map((x) => [x.id, x]));
  const onShift = active.value?.items.filter((x) => !x.clock_out) ?? [];
  const points = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    return {
      date,
      label: prettyDate(date, { weekday: 'short', timeZone: 'UTC' }),
      hours:
        report.value?.items.find((x) => x.period.slice(0, 10) === date)
          ?.hours ?? 0,
    };
  });
  const chartMax = Math.max(1, ...points.map((x) => x.hours));
  const metrics = report.value?.kpis;
  const cards = [
    {
      label: 'Clocked in now',
      value: metrics?.clocked_in_now,
      desc: 'Employees on shift',
      Icon: Fingerprint,
      color: 'mint',
    },
    {
      label: 'Hours this week',
      value: metrics ? compactHours(metrics.hours_this_week) : undefined,
      desc: 'Monday to Sunday',
      Icon: Clock3,
      color: 'blue',
    },
    {
      label: 'Overtime',
      value: metrics ? compactHours(metrics.overtime_hours) : undefined,
      desc: 'This week',
      Icon: Activity,
      color: 'lilac',
    },
    {
      label: 'Late arrivals today',
      value: metrics?.late_arrivals_today,
      desc: 'Across scheduled shifts',
      Icon: TriangleAlert,
      color: 'amber',
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="ATTENDANCE · OVERVIEW"
        title="Workforce overview"
        detail="Review today’s attendance and see how the week is shaping up."
        actions={
          <span className="date-chip">
            <CalendarClock size={17} />
            {prettyDate(today, {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            })}
          </span>
        }
      />
      {report.error && (
        <div className="panel mb-6">
          <Failure error={report.error} onRetry={report.retry} />
        </div>
      )}
      <section className="kpi-grid" aria-label="Key performance indicators">
        {cards.map(({ label, value, desc, Icon, color }) => (
          <article className="panel metric" key={label}>
            <span className={'metric-icon ' + color}>
              <Icon size={19} />
            </span>
            <span className="metric-label">{label}</span>
            {report.loading ? (
              <div
                className="skeleton mt-3 w-1/2"
                role="status"
                aria-label="Loading metric"
              />
            ) : (
              <strong>{value ?? '—'}</strong>
            )}
            <small>{desc}</small>
          </article>
        ))}
      </section>
      <div className="overview-grid">
        <section className="panel chart-panel" aria-labelledby="weekly-trend">
          <div className="panel-head">
            <div>
              <h2 id="weekly-trend">Hours this week</h2>
              <p>
                {prettyDate(monday, {
                  day: 'numeric',
                  month: 'short',
                  timeZone: 'UTC',
                })}{' '}
                to{' '}
                {prettyDate(sunday, {
                  day: 'numeric',
                  month: 'short',
                  timeZone: 'UTC',
                })}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-neutral btn-sm"
              onClick={goReports}
            >
              View reports <ArrowRight size={15} />
            </button>
          </div>
          {report.loading ? (
            <Skeleton rows={6} />
          ) : report.error ? (
            <Empty
              title="Weekly hours unavailable"
              body="Use the retry above to reload the figures."
            />
          ) : !points.some((x) => x.hours > 0) ? (
            <Empty
              title="No recorded hours this week"
              body="Completed time entries will populate this chart."
            />
          ) : (
            <ul
              className="column-chart"
              aria-label="Total recorded hours by day"
            >
              {points.map((x) => {
                const formattedHours = x.hours ? x.hours.toFixed(1) : '0';
                return (
                  <li
                    key={x.date}
                    className={
                      'chart-column ' +
                      (x.date === today ? 'chart-current' : '')
                    }
                    aria-label={`${x.label}: ${formattedHours} hours`}
                  >
                    <span className="chart-num">{formattedHours}</span>
                    <div className="chart-bar-zone">
                      <div
                        className="chart-bar"
                        style={{
                          height:
                            (x.hours
                              ? Math.max(4, (x.hours / chartMax) * 100)
                              : 2) + '%',
                        }}
                      />
                    </div>
                    <span className="chart-caption">{x.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="panel" aria-labelledby="on-clock">
          <div className="panel-head">
            <div>
              <h2 id="on-clock">On the clock</h2>
              <p>Employees with open entries</p>
            </div>
            <span className="realtime-status">
              <span
                className={'live-dot ' + (live === 'live' ? '' : 'muted-dot')}
              />
              {live === 'live'
                ? 'Live'
                : live === 'connecting'
                  ? 'Connecting'
                  : 'Auto-refresh'}
            </span>
          </div>
          {active.loading ? (
            <Skeleton rows={4} />
          ) : active.error ? (
            <Failure error={active.error} onRetry={active.retry} />
          ) : !onShift.length ? (
            <Empty
              title="Nobody is clocked in"
              body="New clock-ins will show here."
            />
          ) : (
            <ul className="active-list">
              {onShift.map((e) => {
                const person = e.employee ?? names.get(e.user_id),
                  name = person?.name ?? 'Employee',
                  onBreak = e.breaks.some((b) => !b.end_at);
                return (
                  <li key={e.id}>
                    <Avatar name={name} url={person?.avatar_url} />
                    <div className="min-w-0 flex-1">
                      <strong>{name}</strong>
                      <small>
                        <Timer size={12} /> Since {prettyTime(e.clock_in)}
                      </small>
                    </div>
                    {onBreak ? (
                      <span className="badge badge-pending">
                        <span className="badge-dot" />
                        On break
                      </span>
                    ) : (
                      <Badge status="open" />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="table-footer">
            <button type="button" className="text-link" onClick={goEntries}>
              Review time entries <ArrowRight size={16} />
            </button>
          </div>
        </section>
      </div>
    </>
  );
}

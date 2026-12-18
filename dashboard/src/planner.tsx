import { useState, type FormEvent } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Plus,
} from 'lucide-react';
import { qs, type Employee, type Shift } from './api';
import {
  addDays,
  dayKey,
  fromCairo,
  localInput,
  prettyDate,
  shiftOnDay,
  startWeek,
} from './time';
import { useQuery } from './query';
import { Busy, Dialog, Empty, Failure, Skeleton } from './ui';
import { type WorkspaceProps } from './entries';

function ShiftDialog({
  shift,
  people,
  defaultDay,
  onClose,
  onSave,
}: {
  shift: Shift | null;
  people: Employee[];
  defaultDay: string;
  onClose: () => void;
  onSave: (body: unknown, cancel?: boolean) => Promise<void>;
}) {
  const [person, setPerson] = useState(shift?.user_id ?? '');
  const [start, setStart] = useState(
    shift ? localInput(shift.planned_start) : defaultDay + 'T09:00',
  );
  const [end, setEnd] = useState(
    shift ? localInput(shift.planned_end) : defaultDay + 'T17:00',
  );
  const [location, setLocation] = useState(shift?.location ?? '');
  const [mode, setMode] = useState<'edit' | 'cancel'>('edit');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancelled =
    shift?.status === 'cancelled' || shift?.status === 'canceled';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'cancel') await onSave({ status: 'cancelled' }, true);
      else {
        const planned_start =
          shift && start === localInput(shift.planned_start)
            ? shift.planned_start
            : fromCairo(start);
        const planned_end =
          shift && end === localInput(shift.planned_end)
            ? shift.planned_end
            : fromCairo(end);
        if (Date.parse(planned_end) <= Date.parse(planned_start))
          throw new Error('The end of the shift must be after the start.');
        if (!location.trim()) throw new Error('Enter a shift location.');
        await onSave({
          user_id: person,
          planned_start,
          planned_end,
          location: location.trim(),
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save shift.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={
        mode === 'cancel'
          ? 'Cancel planned shift'
          : shift
            ? 'Edit planned shift'
            : 'Create planned shift'
      }
      desc="Times are entered in Cairo local time."
      onClose={onClose}
      busy={busy}
    >
      <form className="mt-6 grid gap-4" onSubmit={submit}>
        {mode === 'cancel' ? (
          <p className="subtle">
            This shift will be marked cancelled and will remain in the planner
            for reference.
          </p>
        ) : (
          <>
            <label className="field">
              Employee
              <select
                required
                disabled={cancelled}
                value={person}
                onChange={(e) => setPerson(e.target.value)}
              >
                <option value="">Select an employee</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-grid">
              <label className="field">
                Planned start
                <input
                  type="datetime-local"
                  required
                  disabled={cancelled}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label className="field">
                Planned end
                <input
                  type="datetime-local"
                  required
                  disabled={cancelled}
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </label>
            </div>
            <label className="field">
              Location
              <input
                required
                disabled={cancelled}
                value={location}
                maxLength={150}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Cairo HQ"
              />
            </label>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          {shift && mode === 'edit' && !cancelled && (
            <button
              className="btn btn-danger mr-auto"
              type="button"
              onClick={() => {
                setMode('cancel');
                setError('');
              }}
              disabled={busy}
            >
              Cancel shift
            </button>
          )}
          <button
            className="btn btn-neutral"
            type="button"
            onClick={mode === 'cancel' ? () => setMode('edit') : onClose}
            disabled={busy}
          >
            {mode === 'cancel' ? 'Back' : 'Close'}
          </button>
          {!cancelled && (
            <button
              className={`btn ${mode === 'cancel' ? 'btn-danger' : 'btn-primary'}`}
              type="submit"
              disabled={busy}
            >
              {busy ? (
                <Busy>Saving</Busy>
              ) : mode === 'cancel' ? (
                'Confirm cancellation'
              ) : shift ? (
                'Save shift'
              ) : (
                'Create shift'
              )}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
export function Planner({
  request,
  revision,
  changed,
  failed,
}: WorkspaceProps) {
  const today = dayKey(),
    currentWeek = startWeek(today);
  const [week, setWeek] = useState(currentWeek);
  const [person, setPerson] = useState('');
  const [edit, setEdit] = useState<{
    shift: Shift | null;
    defaultDay: string;
  } | null>(null);
  const people = useQuery<{ items: Employee[] }>('/employees', request, 0);
  const shifts = useQuery<{ items: Shift[] }>(
    '/shifts' + qs({ week, employee_id: person }),
    request,
    revision,
  );
  const names = new Map((people.value?.items ?? []).map((x) => [x.id, x.name]));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  async function save(body: unknown, cancel?: boolean) {
    try {
      await request(
        '/shifts' +
          (edit?.shift ? '/' + encodeURIComponent(edit.shift.id) : ''),
        { method: edit?.shift ? 'PATCH' : 'POST', body },
      );
      setEdit(null);
      changed(
        cancel
          ? 'Shift cancelled.'
          : edit?.shift
            ? 'Shift updated.'
            : 'Shift created.',
      );
    } catch (e) {
      failed(e instanceof Error ? e.message : 'Shift could not be saved.');
      throw e;
    }
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Weekly shift planner</h2>
          <p>
            {prettyDate(week, {
              day: 'numeric',
              month: 'short',
              timeZone: 'UTC',
            })}{' '}
            – {prettyDate(addDays(week, 6))} · Cairo time
          </p>
        </div>
        <button
          className="btn btn-primary"
          disabled={!people.value?.items.length}
          onClick={() =>
            setEdit({
              shift: null,
              defaultDay: week === currentWeek ? today : week,
            })
          }
        >
          <Plus size={17} />
          New shift
        </button>
      </div>
      <div className="planner-tools">
        <div className="flex items-center gap-2">
          <button
            className="icon-btn"
            aria-label="Previous week"
            onClick={() => setWeek(addDays(week, -7))}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            className="btn btn-neutral btn-sm"
            onClick={() => setWeek(currentWeek)}
          >
            <CalendarDays size={15} />
            This week
          </button>
          <button
            className="icon-btn"
            aria-label="Next week"
            onClick={() => setWeek(addDays(week, 7))}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <label className="field inline-field">
          Employee
          <select
            disabled={people.loading}
            value={person}
            onChange={(e) => setPerson(e.target.value)}
          >
            <option value="">All employees</option>
            {people.value?.items.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {people.error && <Failure error={people.error} onRetry={people.retry} />}
      {shifts.loading ? (
        <Skeleton rows={7} />
      ) : shifts.error ? (
        <Failure error={shifts.error} onRetry={shifts.retry} />
      ) : (
        <>
          {!shifts.value?.items.length && (
            <Empty
              title="No shifts scheduled this week"
              body="Create a shift or move to another week."
            />
          )}
          <div className="week-scroll">
            <div className="week-grid">
              {days.map((date) => {
                const list = (shifts.value?.items ?? [])
                  .filter((s) =>
                    shiftOnDay(s.planned_start, s.planned_end, date),
                  )
                  .sort((a, b) =>
                    a.planned_start.localeCompare(b.planned_start),
                  );
                return (
                  <section
                    key={date}
                    className={
                      'week-day ' + (date === today ? 'week-today' : '')
                    }
                    aria-label={prettyDate(date)}
                  >
                    <div className="day-heading">
                      <small>
                        {prettyDate(date, {
                          weekday: 'short',
                          timeZone: 'UTC',
                        })}
                      </small>
                      <b>{date.slice(-2)}</b>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Add shift on ${prettyDate(date)}`}
                        disabled={!people.value?.items.length}
                        onClick={() =>
                          setEdit({ shift: null, defaultDay: date })
                        }
                      >
                        <Plus size={15} />
                      </button>
                    </div>
                    {list.map((s) => {
                      const name =
                          s.employee?.name ??
                          names.get(s.user_id) ??
                          'Employee',
                        cancelled =
                          s.status === 'cancelled' || s.status === 'canceled';
                      return (
                        <button
                          key={s.id}
                          className={
                            'shift-card ' + (cancelled ? 'shift-cancelled' : '')
                          }
                          onClick={() =>
                            setEdit({ shift: s, defaultDay: date })
                          }
                          aria-label={`Edit shift for ${name} on ${prettyDate(date)}`}
                        >
                          <strong>{name}</strong>
                          <span>
                            {
                              shiftOnDay(s.planned_start, s.planned_end, date)
                                ?.label
                            }
                          </span>
                          <small>
                            <MapPin size={11} />
                            {s.location}
                          </small>
                          {cancelled && <em>Cancelled</em>}
                        </button>
                      );
                    })}
                    {!list.length && <p className="day-empty">No shifts</p>}
                  </section>
                );
              })}
            </div>
          </div>
        </>
      )}
      {edit && (
        <ShiftDialog
          shift={edit.shift}
          people={people.value?.items ?? []}
          defaultDay={edit.defaultDay}
          onClose={() => setEdit(null)}
          onSave={save}
        />
      )}
    </section>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { Check, ChevronRight, Filter, Pencil, X } from 'lucide-react';
import {
  qs,
  type Employee,
  type DashboardRequest,
  type Status,
  type Page,
  type Entry,
} from './api';
import {
  compactHours,
  fromCairo,
  localInput,
  prettyDate,
  prettyTime,
  dayKey,
  addDays,
  startWeek,
} from './time';
import { useQuery } from './query';
import { PageHeader } from './overview';
import {
  Avatar,
  Badge,
  Busy,
  Dialog,
  Empty,
  Failure,
  PageButtons,
  Skeleton,
} from './ui';

export type WorkspaceProps = {
  request: DashboardRequest;
  revision: number;
  informed: (message: string) => void;
  changed: (message: string) => void;
  failed: (message: string) => void;
};
type Edit = {
  kind: 'correct' | 'approve' | 'detail';
  entry: Entry;
  name: string;
};

function EditEntry({
  edit,
  onClose,
  save,
}: {
  edit: Edit;
  onClose: () => void;
  save: (edit: Edit, body?: unknown) => Promise<void>;
}) {
  const [incoming, setIncoming] = useState(localInput(edit.entry.clock_in));
  const [outgoing, setOutgoing] = useState(
    edit.entry.clock_out ? localInput(edit.entry.clock_out) : '',
  );
  const [note, setNote] = useState(edit.entry.correction_note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (edit.kind === 'correct') {
        const clock_in =
          incoming === localInput(edit.entry.clock_in)
            ? edit.entry.clock_in
            : fromCairo(incoming);
        const clock_out =
          edit.entry.clock_out && outgoing === localInput(edit.entry.clock_out)
            ? edit.entry.clock_out
            : fromCairo(outgoing);
        if (Date.parse(clock_out) <= Date.parse(clock_in))
          throw new Error('Clock-out must be after clock-in.');
        if (!note.trim()) throw new Error('Enter a correction note.');
        await save(edit, { clock_in, clock_out, correction_note: note.trim() });
      } else await save(edit);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not save. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  const entry = edit.entry;
  return (
    <Dialog
      title={
        edit.kind === 'correct'
          ? 'Correct time entry'
          : edit.kind === 'approve'
            ? 'Approve time entry'
            : 'Time entry details'
      }
      desc={`${edit.name} · ${prettyDate(dayKey(entry.clock_in))}${
        edit.kind === 'correct' && !entry.clock_out
          ? ' · Saving a clock-out closes this entry.'
          : ''
      }`}
      onClose={onClose}
      busy={busy}
    >
      {edit.kind === 'detail' ? (
        <dl className="detail-grid">
          <div>
            <dt>Clock-in</dt>
            <dd>{prettyTime(entry.clock_in)}</dd>
          </div>
          <div>
            <dt>Clock-out</dt>
            <dd>
              {entry.clock_out ? prettyTime(entry.clock_out) : 'Still open'}
            </dd>
          </div>
          <div>
            <dt>Time worked</dt>
            <dd>{compactHours(entry.worked_minutes / 60)}</dd>
          </div>
          <div>
            <dt>Overtime</dt>
            <dd>{compactHours(entry.overtime_minutes / 60)}</dd>
          </div>
          <div>
            <dt>Breaks</dt>
            <dd>
              {entry.breaks.length
                ? entry.breaks
                    .map(
                      (x) =>
                        prettyTime(x.start_at) +
                        ' – ' +
                        (x.end_at ? prettyTime(x.end_at) : 'running'),
                    )
                    .join(', ')
                : 'None recorded'}
            </dd>
          </div>
          <div>
            <dt>Late arrival</dt>
            <dd>{entry.late_minutes ? entry.late_minutes + ' min' : 'None'}</dd>
          </div>
          {entry.break_warning && (
            <div className="col-span-2">
              <dt>Break warning</dt>
              <dd>
                {typeof entry.break_warning === 'string'
                  ? entry.break_warning
                  : 'Break requirement not met'}
              </dd>
            </div>
          )}
          {entry.correction_note && (
            <div className="col-span-2">
              <dt>Correction note</dt>
              <dd>{entry.correction_note}</dd>
            </div>
          )}
        </dl>
      ) : (
        <form className="mt-6 grid gap-4" onSubmit={submit}>
          {edit.kind === 'correct' ? (
            <>
              <div className="form-grid">
                <label className="field">
                  Clock-in (Cairo)
                  <input
                    type="datetime-local"
                    required
                    value={incoming}
                    onChange={(e) => setIncoming(e.target.value)}
                  />
                </label>
                <label className="field">
                  Clock-out (Cairo)
                  <input
                    type="datetime-local"
                    required
                    value={outgoing}
                    onChange={(e) => setOutgoing(e.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                Correction note{' '}
                <textarea
                  required
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Explain why these times changed."
                  rows={3}
                />
              </label>
            </>
          ) : (
            <p className="subtle">
              Mark this entry as reviewed and approved? The existing clock times
              and any correction note will be preserved.
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              className="btn btn-neutral"
              type="button"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? (
                <Busy>Saving</Busy>
              ) : edit.kind === 'correct' ? (
                'Save correction'
              ) : (
                'Approve entry'
              )}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
export function Entries({
  request,
  revision,
  changed,
  failed,
}: WorkspaceProps) {
  const monday = startWeek(dayKey());
  const [employee, setEmployee] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const [from, setFrom] = useState(monday);
  const [to, setTo] = useState(addDays(monday, 6));
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Edit | null>(null);
  const people = useQuery<{ items: Employee[] }>('/employees', request, 0);
  const rangesValid = !from || !to || from <= to;
  const results = useQuery<Page<Entry>>(
    rangesValid
      ? '/time-entries' +
          qs({ employee_id: employee, status, from, to, page, limit: 12 })
      : null,
    request,
    revision,
  );
  const result = results.value;
  useEffect(() => {
    if (!result) return;
    const lastPage = Math.max(1, Math.ceil(result.total / result.limit));
    if (page > lastPage) setPage(lastPage);
  }, [page, result]);
  const names = new Map((people.value?.items ?? []).map((x) => [x.id, x]));
  async function save(edit: Edit, body?: unknown) {
    try {
      await request(
        '/time-entries/' +
          encodeURIComponent(edit.entry.id) +
          (edit.kind === 'approve' ? '/approve' : ''),
        { method: 'PATCH', body },
      );
      setEdit(null);
      changed(
        edit.kind === 'approve' ? 'Time entry approved.' : 'Correction saved.',
      );
    } catch (e) {
      const message =
        e instanceof Error ? e.message : 'Unable to update this entry.';
      failed(message);
      throw e;
    }
  }
  return (
    <>
      <PageHeader
        eyebrow="ATTENDANCE · TIMESHEETS"
        title="Time entries"
        detail="Review attendance, adjust recorded times, and approve completed entries."
      />
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Entry register</h2>
            <p>All dates and times are shown in Cairo time.</p>
          </div>
          <span className="date-chip">
            <Filter size={15} /> Filters
          </span>
        </div>
        <div className="filters">
          <label className="field">
            Employee
            <select
              disabled={people.loading}
              value={employee}
              onChange={(e) => {
                setEmployee(e.target.value);
                setPage(1);
              }}
            >
              <option value="">
                {people.loading ? 'Loading employees…' : 'All employees'}
              </option>
              {people.value?.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            From date
            <input
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <label className="field">
            To date
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <label className="field">
            Status
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as Status | '');
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option>pending</option>
              <option>corrected</option>
              <option>approved</option>
            </select>
          </label>
          <button
            className="btn btn-neutral"
            onClick={() => {
              setEmployee('');
              setStatus('');
              setFrom('');
              setTo('');
              setPage(1);
            }}
          >
            <X size={15} />
            Clear
          </button>
        </div>
        {people.error && (
          <div className="px-5 pb-4">
            <Failure error={people.error} onRetry={people.retry} />
          </div>
        )}
        {!rangesValid ? (
          <p className="form-error m-5" role="alert">
            The end date must be on or after the start date.
          </p>
        ) : results.loading ? (
          <Skeleton rows={7} />
        ) : results.error ? (
          <Failure error={results.error} onRetry={results.retry} />
        ) : !results.value?.items.length ? (
          <Empty
            title="No time entries found"
            body="Try widening the date range or clearing the filters."
          />
        ) : (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Employee</th>
                    <th scope="col">Date</th>
                    <th scope="col">Clock times</th>
                    <th scope="col">Worked</th>
                    <th scope="col">Overtime</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {results.value.items.map((entry) => {
                    const person = entry.employee ?? names.get(entry.user_id),
                      name = person?.name ?? 'Employee';
                    return (
                      <tr key={entry.id}>
                        <td>
                          <div className="person">
                            <Avatar name={name} url={person?.avatar_url} />
                            <div>
                              <strong>{name}</strong>
                              {entry.shift?.location && (
                                <small>{entry.shift.location}</small>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          {prettyDate(dayKey(entry.clock_in), {
                            day: 'numeric',
                            month: 'short',
                            timeZone: 'UTC',
                          })}
                        </td>
                        <td>
                          <span className="mono">
                            {prettyTime(entry.clock_in)} –{' '}
                            {entry.clock_out
                              ? prettyTime(entry.clock_out)
                              : 'Open'}
                          </span>
                        </td>
                        <td>{compactHours(entry.worked_minutes / 60)}</td>
                        <td>
                          {entry.overtime_minutes
                            ? compactHours(entry.overtime_minutes / 60)
                            : '—'}
                        </td>
                        <td>
                          <Badge status={entry.status} />
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              className="icon-btn"
                              title="View entry details"
                              aria-label={`View entry for ${name}`}
                              onClick={() =>
                                setEdit({ entry, name, kind: 'detail' })
                              }
                            >
                              <ChevronRight size={16} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Correct time entry"
                              aria-label={`Correct entry for ${name}`}
                              onClick={() =>
                                setEdit({ entry, name, kind: 'correct' })
                              }
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="icon-btn approve-action"
                              title="Approve time entry"
                              aria-label={`Approve entry for ${name}`}
                              disabled={
                                !entry.clock_out || entry.status === 'approved'
                              }
                              onClick={() =>
                                setEdit({ entry, name, kind: 'approve' })
                              }
                            >
                              <Check size={16} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PageButtons
              page={page}
              limit={results.value.limit}
              total={results.value.total}
              onChange={setPage}
            />
          </>
        )}
      </section>
      {edit && (
        <EditEntry edit={edit} onClose={() => setEdit(null)} save={save} />
      )}
    </>
  );
}

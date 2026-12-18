import { useEffect, useRef, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleX,
  Inbox,
  LoaderCircle,
  X,
} from 'lucide-react';
import type { Status } from './api';

export function Badge({
  status,
}: {
  status: Status | 'open' | 'scheduled' | 'cancelled';
}) {
  return (
    <span className={`badge badge-${status}`}>
      <span className="badge-dot" />
      {status === 'open'
        ? 'On shift'
        : status[0].toUpperCase() + status.slice(1)}
    </span>
  );
}
export function Avatar({
  name,
  size = 'sm',
  url,
}: {
  name: string;
  size?: 'sm' | 'lg';
  url?: string | null;
}) {
  return (
    <span className={'avatar avatar-' + size} aria-hidden="true">
      {url ? (
        <img src={url} alt="" />
      ) : (
        name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => x[0])
          .join('')
      )}
    </span>
  );
}
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      className="space-y-3 px-5 py-5"
      aria-busy="true"
      aria-label="Loading"
      role="status"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="skeleton"
          style={{ width: 100 - (i % 4) * 9 + '%' }}
        />
      ))}
    </div>
  );
}
export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="message-state">
      <Inbox size={23} />
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}
export function Failure({
  error,
  onRetry,
}: {
  error: string;
  onRetry?: () => void;
}) {
  return (
    <div className="message-state" role="alert">
      <AlertTriangle size={23} />
      <strong>Something went wrong</strong>
      <p>{error}</p>
      {onRetry && (
        <button type="button" className="btn btn-neutral" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
export function Dialog({
  title,
  desc,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  desc: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="modal-title"
      aria-describedby="modal-desc"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="flex items-start justify-between gap-5">
        <div>
          <h2 id="modal-title">{title}</h2>
          <p id="modal-desc">{desc}</p>
        </div>
        <button
          type="button"
          className="icon-btn"
          disabled={busy}
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function PageButtons({
  page,
  limit,
  total,
  onChange,
}: {
  page: number;
  limit: number;
  total: number;
  onChange: (page: number) => void;
}) {
  if (!total) return null;
  return (
    <div className="table-footer">
      <span>
        {(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          className="icon-btn"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <ArrowLeft size={17} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={page * limit >= total}
          onClick={() => onChange(page + 1)}
          aria-label="Next page"
        >
          <ArrowRight size={17} />
        </button>
      </div>
    </div>
  );
}
export function Toast({
  notice,
  onClose,
}: {
  notice: { kind: 'ok' | 'error'; text: string } | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (notice) {
      const id = setTimeout(onClose, 4500);
      return () => clearTimeout(id);
    }
  }, [notice, onClose]);
  if (!notice) return null;
  return (
    <div
      className={`toast ${notice.kind === 'error' ? 'toast-error' : ''}`}
      role={notice.kind === 'error' ? 'alert' : 'status'}
    >
      {notice.kind === 'ok' ? (
        <CheckCircle2 size={20} />
      ) : (
        <CircleX size={20} />
      )}
      <p>{notice.text}</p>
      <button
        type="button"
        className="icon-btn"
        onClick={onClose}
        aria-label="Dismiss notification"
      >
        <X size={16} />
      </button>
    </div>
  );
}
export function Busy({ children }: { children: ReactNode }) {
  return (
    <>
      <LoaderCircle size={16} className="animate-spin" />
      {children}
    </>
  );
}

import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { errorText } from '../api/client';
export const kes = (amount: string) => {
  const negative = amount.startsWith('-');
  const [whole = '0', decimal = '00'] = amount.replace('-', '').split('.');
  return `${negative ? '-' : ''}KES ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${decimal === '00' ? '' : `.${decimal}`}`;
};
export const todayNairobi = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
};
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}
export function PageHeader({
  label = 'Workspace',
  title,
  description,
  children,
}: {
  label?: string;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="pageheader">
      <div>
        <div className="eyebrow">{label}</div>
        <h1>{title}</h1>
        {description && <p className="pagedesc">{description}</p>}
      </div>
      {children && <div className="toolbarleft">{children}</div>}
    </div>
  );
}
export function Pill({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="notice" role="alert">
      {errorText(error)}{' '}
      <button className="btn secondary small" onClick={retry}>
        Retry
      </button>
    </div>
  );
}
export function Skeleton() {
  return (
    <p className="sub" role="status">
      Loading…
    </p>
  );
}
export function ProgressBar({ value, label }: { value: string; label: string }) {
  const n = Math.max(0, Math.min(100, parseInt(value, 10) || 0));
  return (
    <div
      className="track"
      role="progressbar"
      aria-label={label}
      aria-valuenow={n}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={`fill ${n >= 100 ? 'warn' : ''}`} style={{ width: `${n}%` }} />
    </div>
  );
}
export function FormField({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (id: string, errorId?: string) => ReactNode;
}) {
  const id = useId(),
    errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, error ? errorId : undefined)}
      {error && (
        <small id={errorId} className="negative" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId(),
    ref = useRef<HTMLDivElement>(null),
    returnFocus = useRef<HTMLElement | null>(null),
    closeHandler = useRef(onClose);
  closeHandler.current = onClose;
  useEffect(() => {
    returnFocus.current = document.activeElement as HTMLElement;
    (
      ref.current?.querySelector<HTMLElement>(
        'input:not([disabled]),select:not([disabled]),textarea',
      ) ?? ref.current?.querySelector<HTMLElement>('button.btn:not([disabled]), button')
    )?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeHandler.current();
      if (event.key === 'Tab' && ref.current) {
        const items = [
          ...ref.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])',
          ),
        ];
        if (!items.length) return;
        const first = items[0]!,
          last = items[items.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      returnFocus.current?.focus();
    };
  }, []);
  return (
    <div className="modalback show">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="modalhead">
          <h2 id={titleId}>{title}</h2>
          <button className="close" aria-label="Close dialog" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function ConfirmDialog({
  title,
  description,
  reason,
  onReasonChange,
  onClose,
  onConfirm,
  pending,
}: {
  title: string;
  description?: string;
  reason?: string;
  onReasonChange?: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p>{description ?? 'Are you sure?'}</p>
      {onReasonChange && (
        <FormField label="Reason (optional)">
          {(id, errorId) => (
            <input
              id={id}
              aria-describedby={errorId}
              maxLength={200}
              value={reason ?? ''}
              onChange={(e) => onReasonChange(e.target.value)}
            />
          )}
        </FormField>
      )}
      <div className="modalactions">
        <button className="btn secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn danger" onClick={onConfirm} disabled={pending}>
          {pending ? 'Working…' : 'Confirm'}
        </button>
      </div>
    </Modal>
  );
}
export function Toast({ message }: { message: string }) {
  return (
    <div className={`toast ${message ? 'show' : ''}`} role="status" aria-live="polite">
      {message}
    </div>
  );
}

import { useEffect, useId, useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorDetails, errorText } from '../api/client';
import { formatAmount } from '../format';
import { Icon } from './DesignIcon';
import type { IconName } from './DesignIcon';

export { money } from '../format';
/** Subscription money (plans, invoices, collections) is always KES, whatever the display setting. */
export const kes = (amount: string) => formatAmount(amount, 'KES');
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
export function EmptyState({
  children,
  title,
  icon,
  action,
}: {
  children: ReactNode;
  title?: string;
  icon?: IconName;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon && (
        <span className="tile">
          <Icon name={icon} />
        </span>
      )}
      {title && <strong>{title}</strong>}
      <p>{children}</p>
      {action}
    </div>
  );
}
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  const details = errorDetails(error);
  const [copied, setCopied] = useState(false);
  return (
    <div className="notice danger" role="alert">
      <span>{errorText(error)}</span>
      <span className="actions">
        {details && (
          <button
            className="text-button"
            onClick={() => void navigator.clipboard.writeText(details).then(() => setCopied(true))}
          >
            {copied ? 'Copied' : 'Copy error details'}
          </button>
        )}
        <button className="btn secondary small" onClick={retry}>
          Retry
        </button>
      </span>
    </div>
  );
}
export function Skeleton() {
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">Loading…</span>
      <i />
      <i />
      <i />
    </div>
  );
}
export function ProgressBar({
  value,
  label,
  tone,
  thick,
}: {
  value: string | number;
  label: string;
  tone?: 'green' | 'amber' | 'red' | 'purple' | 'over';
  thick?: boolean;
}) {
  const n = Math.max(0, Math.min(100, parseInt(String(value), 10) || 0));
  return (
    <div
      className={`track ${thick ? 'thick' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuenow={n}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={`fill ${tone ?? ''}`} style={{ width: `${n}%` }} />
    </div>
  );
}
export function KpiCard({
  label,
  value,
  detail,
  icon,
  tone = '',
  children,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  icon?: IconName;
  tone?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`card metric ${tone}`}>
      <span className="metric-head">
        {label}
        {icon && (
          <span className="metric-icon">
            <Icon name={icon} />
          </span>
        )}
      </span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
      {children}
    </section>
  );
}
export function IconButton({
  label,
  icon,
  onClick,
  danger,
  disabled,
}: {
  label: string;
  icon: IconName;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${danger ? 'danger' : ''}`}
      aria-label={label}
      data-tip={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={icon} />
    </button>
  );
}
/** Closes on Escape, an outside click or a chosen item. */
export function Popover({
  label,
  trigger,
  className = 'icon-button',
  wide,
  children,
}: {
  label: string;
  trigger: ReactNode;
  className?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false),
    host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      host.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="popover-host" ref={host}>
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={`popover ${wide ? 'wide' : ''}`}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('button,a')) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
export function OverflowMenu({
  label,
  items,
}: {
  label: string;
  items: { label: string; onClick: () => void; danger?: boolean }[];
}) {
  return (
    <Popover label={label} trigger={<Icon name="more" />}>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className={item.danger ? 'danger' : ''}
          onClick={item.onClick}
        >
          {item.label}
        </button>
      ))}
    </Popover>
  );
}
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
/** Photo when there is one (fetched with the session token), initials otherwise. */
export function Avatar({
  name,
  photo,
  large,
}: {
  name: string;
  photo?: { key: readonly unknown[]; load: () => Promise<{ dataUrl: string | null }> } | null;
  large?: boolean;
}) {
  const query = useQuery({
    queryKey: ['avatar', ...(photo?.key ?? [])],
    queryFn: () => photo!.load(),
    enabled: !!photo,
    staleTime: Infinity,
  });
  return (
    <span className={`avatar ${large ? 'large' : ''}`} aria-hidden="true">
      {photo && query.data?.dataUrl ? <img src={query.data.dataUrl} alt="" /> : initialsOf(name)}
    </span>
  );
}
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="password">
      <input {...props} type={show ? 'text' : 'password'} />
      <button
        type="button"
        className="icon-button"
        aria-label={show ? 'Hide password' : 'Show password'}
        aria-pressed={show}
        onClick={() => setShow(!show)}
      >
        <Icon name={show ? 'eyeOff' : 'eye'} />
      </button>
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
  initialFocus,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** CSS selector inside the dialog; defaults to the first field. */
  initialFocus?: string;
}) {
  const titleId = useId(),
    ref = useRef<HTMLDivElement>(null),
    returnFocus = useRef<HTMLElement | null>(null),
    closeHandler = useRef(onClose);
  closeHandler.current = onClose;
  useEffect(() => {
    returnFocus.current = document.activeElement as HTMLElement;
    (
      (initialFocus ? ref.current?.querySelector<HTMLElement>(initialFocus) : null) ??
      ref.current?.querySelector<HTMLElement>(
        'input:not([disabled]),select:not([disabled]),textarea',
      ) ??
      ref.current?.querySelector<HTMLElement>('button.btn:not([disabled]), button')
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
    <div
      className="modalback show"
      onPointerDown={(e) => {
        // Only a press on the backdrop itself dismisses, never a drag that ends there.
        if (e.target === e.currentTarget) onClose();
      }}
    >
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
/** For irreversible deletes: the word DELETE must be typed, and Cancel has focus. */
export function DeleteDialog({
  title,
  description,
  onClose,
  onConfirm,
  pending,
}: {
  title: string;
  description: ReactNode;
  onClose: () => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  const [typed, setTyped] = useState('');
  return (
    <Modal title={title} onClose={onClose} initialFocus="[data-cancel]">
      <p>{description}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (typed === 'DELETE' && !pending) onConfirm();
        }}
      >
        <FormField label="Type DELETE to confirm">
          {(id) => (
            <input
              id={id}
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          )}
        </FormField>
        <div className="modalactions">
          <button type="button" className="btn secondary" data-cancel onClick={onClose}>
            Cancel
          </button>
          <button className="btn danger" disabled={typed !== 'DELETE' || pending}>
            {pending ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </form>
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

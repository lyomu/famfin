import type { ReactNode } from 'react';
import type { AdminCell, AdminTable } from '@famfin/contracts';
import { Avatar, EmptyState, Pill } from '../components/ui';
import { formatDateTime } from '../format';

export const label = (text: string) =>
  text.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

export function cell(value: AdminCell | undefined) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
  return String(value);
}

const TONES: Record<string, string> = {
  active: 'green',
  paid: 'green',
  succeeded: 'green',
  sent: 'green',
  success: 'green',
  completed: 'green',
  trialing: '',
  pending: 'amber',
  reconciling: 'amber',
  initiated: 'amber',
  past_due: 'amber',
  disabled: 'red',
  suspended: 'red',
  failed: 'red',
  failure: 'red',
  denied: 'red',
  declined: 'red',
};
export const StatusPill = ({ value }: { value: string }) => (
  <Pill tone={TONES[value] ?? 'grey'}>{value}</Pill>
);

export function DataTable({
  data,
  onView,
}: {
  data: AdminTable;
  onView?: (row: Record<string, AdminCell>) => void;
}) {
  return !data.items.length ? (
    <EmptyState>No matching records.</EmptyState>
  ) : (
    <div className="tablewrap">
      <table className="table stacked">
        <thead>
          <tr>
            {data.columns.map((c) => (
              <th key={c.key} scope="col">
                {c.label}
              </th>
            ))}
            {onView && <th scope="col">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {data.items.map((row) => (
            <tr
              key={String(row.id)}
              className={onView ? 'clickable' : ''}
              onClick={
                onView
                  ? (e) => {
                      if (!(e.target as HTMLElement).closest('button,a')) onView(row);
                    }
                  : undefined
              }
            >
              {data.columns.map((c) => (
                <td key={c.key} data-label={c.label}>
                  {c.key === 'fullName' ? (
                    <span className="person">
                      <Avatar name={String(row[c.key] ?? '')} />
                      {cell(row[c.key])}
                    </span>
                  ) : c.key === 'status' && typeof row[c.key] === 'string' ? (
                    <StatusPill value={String(row[c.key])} />
                  ) : (
                    cell(row[c.key])
                  )}
                </td>
              ))}
              {onView && (
                <td data-label="Actions">
                  <button className="btn secondary small" onClick={() => onView(row)}>
                    View
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PageHeading({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="pageheader">
      <div>
        <div className="eyebrow">Platform workspace</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children && <div className="toolbarleft">{children}</div>}
    </div>
  );
}

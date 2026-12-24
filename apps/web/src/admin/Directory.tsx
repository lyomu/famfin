import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AdminDetail, AdminResource, AdminTable } from '@famfin/contracts';
import { errorText } from '../api/client';
import { Card, ErrorState, Modal, PasswordInput, Skeleton } from '../components/ui';
import { adminRequest } from './client';
import { actions, ActionForm } from './Actions';
import type { Action } from './Actions';
import { cell, DataTable, label, PageHeading } from './common';

const descriptions: Record<AdminResource, string> = {
  users: 'Manage account access and sessions.',
  households: 'Manage household access without viewing private finances.',
  subscriptions: 'Review entitlement and renewal states.',
  invoices: 'FamFin subscription invoices and payment status.',
  payments: 'Investigate payment attempts. Reconciliation never initiates a new charge.',
  emails: 'Inspect delivery status. Verification codes and message contents remain private.',
  privacy: 'Review requests and record external fulfillment. This console does not erase data.',
  holds: 'Preserve records pending review. Creating a hold does not enable cleanup jobs.',
  audit: 'Operational actions and outcomes. Private financial metadata is excluded.',
};
const statuses: Record<AdminResource, string[]> = {
  users: ['active', 'disabled'],
  households: ['active', 'suspended', 'closed'],
  subscriptions: ['trialing', 'active', 'past_due', 'expired', 'canceled'],
  invoices: ['pending', 'paid', 'failed'],
  payments: ['initiated', 'pending', 'reconciling', 'succeeded', 'failed'],
  emails: ['pending', 'sent', 'failed', 'expired'],
  privacy: ['pending', 'completed', 'declined', 'canceled'],
  holds: ['active', 'released'],
  audit: ['success', 'failure', 'denied'],
};
const titles: Record<AdminResource, string> = {
  users: 'Users',
  households: 'Households',
  subscriptions: 'Subscriptions',
  invoices: 'Invoices',
  payments: 'Payment issues',
  emails: 'Email delivery',
  privacy: 'Privacy requests',
  holds: 'Preservation holds',
  audit: 'Audit history',
};

function Detail({
  resource,
  id,
  userId,
  onClose,
  notify,
}: {
  resource: AdminResource;
  id: string;
  userId: string;
  onClose: () => void;
  notify: (s: string) => void;
}) {
  const qc = useQueryClient(),
    [action, setAction] = useState<Action | null>(null);
  const detail = useQuery({
    queryKey: ['admin', resource, id],
    queryFn: () => adminRequest<AdminDetail>(`/${resource}/${id}`),
  });
  if (action)
    return (
      <ActionForm
        action={action}
        onClose={() => setAction(null)}
        onDone={() => {
          void qc.invalidateQueries({ queryKey: ['admin'] });
          onClose();
        }}
        resource={resource}
        id={id}
        notify={notify}
      />
    );
  return (
    <Modal title="Record details" onClose={onClose}>
      {detail.isPending ? (
        <Skeleton />
      ) : detail.isError ? (
        <ErrorState error={detail.error} retry={() => void detail.refetch()} />
      ) : (
        <div className="admin-detail">
          <dl>
            {Object.entries(detail.data.record)
              .filter(([key]) => key !== 'canRetry')
              .map(([key, value]) => (
                <div key={key}>
                  <dt>{label(key.replace(/([A-Z])/g, ' $1'))}</dt>
                  <dd>{cell(value)}</dd>
                </div>
              ))}
          </dl>
          <div className="admin-detail-actions">
            {actions(resource, detail.data.record, userId).map((a) => (
              <button className="btn secondary small" key={a.key} onClick={() => setAction(a)}>
                {a.name}
              </button>
            ))}
          </div>
          {detail.data.related.map((table, index) => (
            <section key={index}>
              <h3>{table.title}</h3>
              <DataTable data={table} />
              {table.total > table.items.length && (
                <p className="sub">
                  Showing {table.items.length} of {table.total} records.
                </p>
              )}
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function HoldForm({
  onClose,
  notify,
}: {
  onClose: () => void;
  notify: (s: string) => void;
}) {
  const qc = useQueryClient(),
    [type, setType] = useState('household'),
    [id, setId] = useState(''),
    [reason, setReason] = useState(''),
    [expires, setExpires] = useState(''),
    [password, setPassword] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminRequest('/auth/reauthenticate', { password });
      setPassword('');
      await adminRequest('/holds', {
        subjectType: type,
        subjectId: id,
        reason,
        ...(expires ? { expiresAt: expires } : {}),
      });
      void qc.invalidateQueries({ queryKey: ['admin'] });
      notify('Preservation hold created.');
      onClose();
    } catch (e) {
      setPassword('');
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Create preservation hold" onClose={onClose}>
      <form className="admin-form" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="hold-type">Subject</label>
          <select id="hold-type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="household">Household</option>
            <option value="provider_event">Provider event</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="hold-id">Subject ID</label>
          <input id="hold-id" required value={id} onChange={(e) => setId(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="hold-reason">Preservation reason</label>
          <textarea
            id="hold-reason"
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="hold-expiry">Expiry in UTC (optional)</label>
          <input
            id="hold-expiry"
            placeholder="2027-01-31T12:00:00Z"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="hold-password">Confirm your password</label>
          <PasswordInput
            id="hold-password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p className="negative" role="alert">
            {error}
          </p>
        )}
        <button className="btn" disabled={busy}>
          {busy ? 'Creating…' : 'Create hold'}
        </button>
      </form>
    </Modal>
  );
}

export function Directory({
  resource,
  userId,
  notify,
}: {
  resource: AdminResource;
  userId: string;
  notify: (s: string) => void;
}) {
  const [q, setQ] = useState(''),
    [debounced, setDebounced] = useState(''),
    [status, setStatus] = useState(''),
    [verified, setVerified] = useState(''),
    navigate = useNavigate(),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState<string | null>(null),
    [hold, setHold] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);
  const params = new URLSearchParams({
    page: String(page),
    limit: '25',
    ...(debounced ? { q: debounced } : {}),
    ...(status ? { status } : {}),
    ...(verified ? { verified } : {}),
  });
  const query = useQuery({
    queryKey: ['admin', resource, debounced, status, verified, page],
    queryFn: () => adminRequest<AdminTable>(`/${resource}?${params}`),
  });
  return (
    <>
      <PageHeading title={titles[resource]} description={descriptions[resource]} />
      <Card>
        <div className="toolbar admin-filters">
          <div className="toolbarleft">
            <label className="sr-only" htmlFor="admin-search">
              Search records
            </label>
            <input
              id="admin-search"
              className="select"
              placeholder={
                resource === 'privacy'
                  ? 'Search requester email or record ID'
                  : resource === 'emails'
                    ? 'Search template or record ID'
                    : 'Search records or paste record ID'
              }
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <label className="sr-only" htmlFor="admin-status">
              {resource === 'subscriptions' ? 'Stored status' : 'Status'}
            </label>
            <select
              id="admin-status"
              className="select"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">
                {resource === 'subscriptions' ? 'All stored states' : 'All statuses'}
              </option>
              {statuses[resource].map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
            {resource === 'users' && (
              <select
                className="select"
                aria-label="Email verification"
                value={verified}
                onChange={(e) => {
                  setVerified(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Verified or not</option>
                <option value="true">Verified</option>
                <option value="false">Not verified</option>
              </select>
            )}
          </div>
          <div className="admin-detail-actions">
            <button
              className="btn secondary small"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Refresh
            </button>
            {resource === 'holds' && (
              <button className="btn small" onClick={() => setHold(true)}>
                Create hold
              </button>
            )}
          </div>
        </div>
        {query.isPending ? (
          <Skeleton />
        ) : query.isError ? (
          <ErrorState error={query.error} retry={() => void query.refetch()} />
        ) : (
          <>
            <DataTable
              data={query.data}
              onView={(row) =>
                resource === 'users'
                  ? navigate(`/admin/users/${String(row.id)}`)
                  : setSelected(String(row.id))
              }
            />
            <div className="toolbar admin-pagination">
              <span className="sub">
                Page {page} · {query.data.total} records
              </span>
              <div className="admin-detail-actions">
                <button
                  className="btn secondary small"
                  disabled={page === 1 || query.isFetching}
                  onClick={() => setPage((v) => v - 1)}
                >
                  Previous
                </button>
                <button
                  className="btn secondary small"
                  disabled={page * 25 >= query.data.total || query.isFetching}
                  onClick={() => setPage((v) => v + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </Card>
      {selected && (
        <Detail
          resource={resource}
          id={selected}
          userId={userId}
          onClose={() => setSelected(null)}
          notify={notify}
        />
      )}{' '}
      {hold && <HoldForm onClose={() => setHold(false)} notify={notify} />}
    </>
  );
}

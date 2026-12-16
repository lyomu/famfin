import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type {
  AdminCell,
  AdminDetail,
  AdminOverview,
  AdminProfile,
  AdminResource,
  AdminTable,
} from '@famfin/contracts';
import { Card, EmptyState, ErrorState, Modal, Skeleton, Toast, kes } from '../components/ui';
import { Icon } from '../components/DesignIcon';
import type { IconName } from '../components/DesignIcon';
import { errorText } from '../api/client';
import { applyTheme, readTheme } from '../theme';
import { adminRequest, onAdminSignedOut, refreshAdmin, setAdminToken } from './client';
import './admin.css';
import { SupportPage } from '../pages/Support';
import { AnnouncementsPage } from './Announcements';

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const nav: { path: string; label: string; icon: IconName }[] = [
  { path: '', label: 'Overview', icon: 'grid' },
  { path: 'users', label: 'Users', icon: 'users' },
  { path: 'households', label: 'Households', icon: 'home' },
  { path: 'subscriptions', label: 'Subscriptions', icon: 'wallet' },
  { path: 'invoices', label: 'Invoices', icon: 'card' },
  { path: 'payments', label: 'Payment issues', icon: 'swap' },
  { path: 'emails', label: 'Email delivery', icon: 'bell' },
  { path: 'privacy', label: 'Privacy requests', icon: 'settings' },
  { path: 'holds', label: 'Preservation holds', icon: 'target' },
  { path: 'audit', label: 'Audit history', icon: 'chart' },
  { path: 'health', label: 'Service health', icon: 'sun' },
  { path: 'support', label: 'Support', icon: 'users' },
  { path: 'announcements', label: 'Announcements', icon: 'bell' },
];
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
const label = (text: string) => text.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
function cell(value: AdminCell | undefined) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value))
    return new Intl.DateTimeFormat('en-KE', {
      timeZone: 'Africa/Nairobi',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  return String(value);
}
function Brand() {
  return (
    <div className="brand">
      <span className="logo">F</span>
      <div>
        <strong>FamFin</strong>
        <small>Founder console</small>
      </div>
    </div>
  );
}

function Login({ ready }: { ready: () => void }) {
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [code, setCode] = useState(''),
    [challenge, setChallenge] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [resendAt, setResendAt] = useState(0),
    [resendInfo, setResendInfo] = useState('');
  const [, tick] = useState(0);
  useEffect(() => {
    if (!resendAt) return;
    const timer = setTimeout(() => tick((v) => v + 1), Math.max(0, resendAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAt]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (!challenge) {
        const result = await adminRequest<{ challengeId: string } | { accessToken: string }>(
          '/auth/login',
          { email, password },
        );
        setPassword('');
        if ('accessToken' in result) {
          setAdminToken(result.accessToken);
          ready();
          return;
        }
        setChallenge(result.challengeId);
        setResendAt(Date.now() + 60000);
      } else {
        const result = await adminRequest<{ accessToken: string }>('/auth/verify', {
          challengeId: challenge,
          code,
        });
        setAdminToken(result.accessToken);
        ready();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="main auth-main auth-redesign">
      <section className="card auth-card">
        <Brand />
        <h1>Founder sign-in</h1>
        <p className="auth-description">
          {challenge
            ? `Enter the verification code sent to ${email}.`
            : 'Manage FamFin’s accounts, subscriptions and operations.'}
        </p>
        <form className="auth-form" aria-label="Founder sign-in" onSubmit={(e) => void submit(e)}>
          {!challenge ? (
            <>
              <div className="field">
                <label htmlFor="admin-email">Email</label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="admin-password">Password</label>
                <input
                  id="admin-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="admin-code">6-digit email code</label>
              <input
                id="admin-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="negative">
              {error}
            </p>
          )}
          {resendInfo && <p role="status">{resendInfo}</p>}
          <button className="btn" disabled={busy}>
            {busy ? 'Please wait…' : challenge ? 'Verify and sign in' : 'Continue'}
          </button>
        </form>
        {challenge && (
          <div className="admin-login-options">
            <button
              className="text-button"
              disabled={busy || Date.now() < resendAt}
              onClick={() => {
                setBusy(true);
                setError('');
                void adminRequest('/auth/resend', { challengeId: challenge })
                  .then(() => {
                    setResendAt(Date.now() + 60000);
                    setResendInfo('A new code was requested. Check your email.');
                  })
                  .catch((e) => setError(errorText(e)))
                  .finally(() => setBusy(false));
              }}
            >
              Resend code
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setChallenge('');
                setCode('');
                setError('');
                setResendInfo('');
              }}
            >
              Use another account
            </button>
          </div>
        )}
        <div className="auth-links">
          <Link to="/">Back to FamFin</Link>
          <span>Provisioned founder access only</span>
        </div>
      </section>
    </main>
  );
}

function DataTable({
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
      <table className="table">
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
            <tr key={String(row.id)}>
              {data.columns.map((c) => (
                <td key={c.key}>{cell(row[c.key])}</td>
              ))}
              {onView && (
                <td>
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
function PageHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="toolbar">
      <div>
        <div className="eyebrow">Platform workspace</div>
        <h1>{title}</h1>
        <p className="sub">{description}</p>
      </div>
    </div>
  );
}

function Overview() {
  const query = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => adminRequest<AdminOverview>('/overview'),
  });
  return (
    <>
      <PageHeading
        title="Platform overview"
        description="Accounts, subscriptions and operational work needing attention."
      />
      {query.isPending ? (
        <Skeleton />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <div className="admin-metrics">
            {[
              ['Users', query.data.users],
              ['Households', query.data.households],
              ['Payment issues', query.data.paymentIssues],
              ['Privacy requests', query.data.pendingPrivacyRequests],
              ['Disabled accounts', query.data.disabledUsers],
              ['Suspended households', query.data.suspendedHouseholds],
              ['Failed emails', query.data.failedEmails],
            ].map(([name, value]) => (
              <Card key={name}>
                <div className="sub">{name}</div>
                <div className="amount">{value}</div>
              </Card>
            ))}
          </div>
          <div className="grid admin-overview-grid">
            <Card>
              <h2>Subscription states</h2>
              {query.data.subscriptionStates.length ? (
                query.data.subscriptionStates.map((state) => (
                  <div className="admin-summary-row" key={state.status}>
                    <span>{label(state.status)}</span>
                    <strong>{state.count}</strong>
                  </div>
                ))
              ) : (
                <EmptyState>No subscriptions yet.</EmptyState>
              )}
            </Card>
            <Card>
              <h2>Subscription collections</h2>
              <p className="sub">Test / sandbox payments</p>
              <div className="amount">{kes(query.data.testCollections)}</div>
              <p className="sub">
                Live collections are unavailable. Live billing has not been enabled.
              </p>
              <Link to="/admin/payments">Review payment attempts</Link>
            </Card>
          </div>
        </>
      )}
    </>
  );
}

type Action = { key: string; name: string };
function actions(
  resource: AdminResource,
  row: Record<string, AdminCell>,
  userId: string,
): Action[] {
  if (resource === 'users' && row.id !== userId)
    return [
      {
        key: row.status === 'disabled' ? 'reactivate' : 'suspend',
        name: row.status === 'disabled' ? 'Reactivate account' : 'Suspend account',
      },
      { key: 'revoke_sessions', name: 'Revoke all sessions' },
    ];
  if (resource === 'households' && row.status !== 'closed')
    return [
      {
        key: row.status === 'suspended' ? 'reactivate' : 'suspend',
        name: row.status === 'suspended' ? 'Reactivate household' : 'Suspend household',
      },
    ];
  if ((resource === 'payments' || resource === 'emails') && row.canRetry)
    return [
      { key: 'retry', name: resource === 'payments' ? 'Queue reconciliation' : 'Retry delivery' },
    ];
  if (resource === 'privacy' && row.status === 'pending')
    return [
      { key: 'review', name: 'Record review' },
      { key: 'approve', name: 'Approve request' },
      { key: 'decline', name: 'Decline request' },
      { key: 'complete_external', name: 'Record external fulfillment' },
    ];
  if (resource === 'holds' && row.status === 'active')
    return [{ key: 'release', name: 'Release hold' }];
  return [];
}

function ActionForm({
  title,
  onClose,
  onDone,
  resource,
  id,
  action,
  notify,
}: {
  title: string;
  onClose: () => void;
  onDone: () => void;
  resource: AdminResource;
  id: string;
  action: string;
  notify: (s: string) => void;
}) {
  const [reason, setReason] = useState(''),
    [password, setPassword] = useState(''),
    [evidence, setEvidence] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminRequest('/auth/reauthenticate', { password });
      setPassword('');
      await adminRequest(`/${resource}/${id}/actions`, {
        action,
        reason,
        ...(evidence ? { evidenceReference: evidence } : {}),
      });
      notify(action === 'retry' ? 'Operation queued for processing.' : 'Operation recorded.');
      onDone();
    } catch (e) {
      setPassword('');
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="admin-form" onSubmit={(e) => void submit(e)}>
        {resource === 'households' && action === 'suspend' && (
          <p className="notice">
            Finance access will be restricted. This does not cancel or refund the subscription.
          </p>
        )}
        {action === 'complete_external' && (
          <p className="notice">
            Record this only after approved fulfillment has been completed outside this console. No
            data is deleted by this action.
          </p>
        )}
        <div className="field">
          <label htmlFor="admin-reason">Reason</label>
          <textarea
            id="admin-reason"
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        {action === 'complete_external' && (
          <div className="field">
            <label htmlFor="admin-evidence">External fulfillment reference</label>
            <input
              id="admin-evidence"
              required
              maxLength={200}
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="admin-confirm-password">Confirm your password</label>
          <input
            id="admin-confirm-password"
            type="password"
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
        <div className="admin-form-actions">
          <button type="button" className="btn secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy}>
            {busy ? 'Recording…' : 'Confirm'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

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
        title={action.name}
        onClose={() => setAction(null)}
        onDone={() => {
          void qc.invalidateQueries({ queryKey: ['admin'] });
          onClose();
        }}
        resource={resource}
        id={id}
        action={action.key}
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

function HoldForm({ onClose, notify }: { onClose: () => void; notify: (s: string) => void }) {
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
          <input
            id="hold-password"
            type="password"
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

function Directory({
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
  });
  const query = useQuery({
    queryKey: ['admin', resource, debounced, status, page],
    queryFn: () => adminRequest<AdminTable>(`/${resource}?${params}`),
  });
  return (
    <>
      <PageHeading
        title={nav.find((n) => n.path === resource)!.label}
        description={descriptions[resource]}
      />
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
            <DataTable data={query.data} onView={(row) => setSelected(String(row.id))} />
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

type Health = {
  status: string;
  observedAt: string;
  dependencies: Record<string, { ok: boolean; latencyMs: number }>;
  worker: { status: string; lastSeenAt: string | null };
  outbox: { pending: number; oldestAt: string | null };
  reconciliation: { pending: number; oldestAt: string | null };
};
function HealthPage() {
  const query = useQuery({
    queryKey: ['admin', 'health'],
    queryFn: () => adminRequest<Health>('/health'),
  });
  return (
    <>
      <PageHeading
        title="Service health"
        description="A point-in-time view of dependencies and worker progress."
      />
      <button
        className="btn secondary small"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        Refresh health
      </button>
      {query.isPending ? (
        <Skeleton />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <div className="admin-health">
          <Card>
            <h2>Dependencies</h2>
            {Object.entries(query.data.dependencies).map(([name, status]) => (
              <div className="admin-summary-row" key={name}>
                <span>{label(name)}</span>
                <strong>
                  {status.ok ? 'Healthy' : 'Unavailable'} · {status.latencyMs} ms
                </strong>
              </div>
            ))}
            <div className="admin-summary-row">
              <span>Worker</span>
              <strong>{label(query.data.worker.status)}</strong>
            </div>
            <p className="sub">Last heartbeat: {cell(query.data.worker.lastSeenAt)}</p>
            <p className="sub">Observed: {cell(query.data.observedAt)}</p>
          </Card>
          <Card>
            <h2>Processing backlog</h2>
            <div className="admin-summary-row">
              <span>Pending email events</span>
              <strong>{query.data.outbox.pending}</strong>
            </div>
            <p className="sub">Oldest: {cell(query.data.outbox.oldestAt)}</p>
            <div className="admin-summary-row">
              <span>Pending reconciliation</span>
              <strong>{query.data.reconciliation.pending}</strong>
            </div>
            <p className="sub">Oldest: {cell(query.data.reconciliation.oldestAt)}</p>
          </Card>
        </div>
      )}
    </>
  );
}

function Shell({ profile, signout }: { profile: AdminProfile; signout: () => Promise<void> }) {
  const location = useLocation(),
    [theme, setTheme] = useState(readTheme),
    [toast, setToast] = useState('');
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const active =
    nav.find((n) => location.pathname === `/admin${n.path ? '/' + n.path : ''}`)?.label ??
    'Founder console';
  return (
    <div className="app redesign-shell admin-shell">
      <aside className="sidebar">
        <Brand />
        <div className="navlabel">Platform</div>
        <nav className="nav" aria-label="Platform navigation">
          {nav.map((item) => (
            <NavLink
              key={item.path}
              to={`/admin${item.path ? '/' + item.path : ''}`}
              end
              className={({ isActive }) => (isActive ? 'active' : '')}
              aria-label={item.label}
            >
              <span className="ico">
                <Icon name={item.icon} />
              </span>
              <span className="navtext">{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="connection">Founder access</div>
          <div className="profile-button">
            <b>{profile.fullName[0]}</b>
            <span>
              {profile.fullName}
              <small>Platform owner</small>
            </span>
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="crumb">
            <Icon name="home" size={16} />
            <Icon name="chevron" size={13} />
            <strong>{active}</strong>
          </div>
          <div className="topright">
            <button
              className="theme-toggle"
              aria-label="Toggle theme"
              onClick={() => {
                const next = theme === 'light' ? 'dark' : 'light';
                applyTheme(next);
                setTheme(next);
              }}
            >
              <Icon name="sun" />
            </button>
            <button
              className="btn secondary small"
              onClick={() => void signout().catch((e) => setToast(errorText(e)))}
            >
              Log out
            </button>
          </div>
        </header>
        <Routes>
          <Route index element={<Overview />} />
          {nav
            .filter((n) => n.path && !['health', 'support', 'announcements'].includes(n.path))
            .map((item) => (
              <Route
                key={item.path}
                path={item.path}
                element={
                  <Directory
                    key={item.path}
                    resource={item.path as AdminResource}
                    userId={profile.id}
                    notify={setToast}
                  />
                }
              />
            ))}
          <Route path="health" element={<HealthPage />} />
          <Route path="support" element={<SupportPage founder />} />
          <Route path="announcements" element={<AnnouncementsPage />} />
          <Route path="login" element={<Navigate to="/admin" replace />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
      <Toast message={toast} />
    </div>
  );
}

function Root() {
  const qc = useQueryClient(),
    navigate = useNavigate(),
    navigation = useRef(navigate),
    [ready, setReady] = useState(false),
    [signedIn, setSignedIn] = useState(false);
  navigation.current = navigate;
  useEffect(() => {
    onAdminSignedOut(() => {
      setSignedIn(false);
      qc.clear();
      navigation.current('/admin/login', { replace: true });
    });
    let mounted = true;
    void refreshAdmin().then((ok) => {
      if (mounted) {
        setSignedIn(ok);
        setReady(true);
      }
    });
    return () => {
      mounted = false;
      onAdminSignedOut(() => {});
    };
  }, [qc]);
  const profile = useQuery({
    queryKey: ['admin', 'me'],
    queryFn: () => adminRequest<AdminProfile>('/auth/me'),
    enabled: signedIn,
  });
  if (!ready)
    return (
      <main className="main auth-main">
        <Skeleton />
      </main>
    );
  if (!signedIn)
    return (
      <Login
        ready={() => {
          setSignedIn(true);
          navigate('/admin', { replace: true });
        }}
      />
    );
  if (profile.isPending)
    return (
      <main className="main auth-main">
        <Skeleton />
      </main>
    );
  if (profile.isError)
    return (
      <main className="main auth-main">
        <ErrorState error={profile.error} retry={() => void profile.refetch()} />
        <button
          className="btn secondary"
          onClick={() => {
            setSignedIn(false);
            qc.clear();
            setAdminToken(null);
          }}
        >
          Back to sign-in
        </button>
      </main>
    );
  return (
    <Shell
      profile={profile.data}
      signout={async () => {
        await adminRequest('/auth/logout', {});
        setAdminToken(null);
        setSignedIn(false);
        qc.clear();
        navigate('/admin/login', { replace: true });
      }}
    />
  );
}
export function AdminApp() {
  return (
    <QueryClientProvider client={client}>
      <Root />
    </QueryClientProvider>
  );
}

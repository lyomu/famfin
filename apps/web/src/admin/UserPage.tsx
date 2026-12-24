import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { AdminActivityKind, AdminActivityPage, AdminDetail } from '@famfin/contracts';
import { Avatar, Card, EmptyState, ErrorState, KpiCard, Pill, Skeleton } from '../components/ui';
import { formatDate, formatDateTime } from '../format';
import { adminRequest } from './client';
import { actions, ActionForm } from './Actions';
import type { Action } from './Actions';
import { cell, DataTable, label, StatusPill } from './common';

const TABS = ['Activity', 'Sessions', 'Households', 'Subscription', 'Support'] as const;
const KINDS: [AdminActivityKind | '', string][] = [
  ['', 'All'],
  ['signin', 'Sign-ins'],
  ['security', 'Security'],
  ['household', 'Household'],
  ['finance', 'Finance'],
  ['support', 'Support'],
];

function Activity({ id }: { id: string }) {
  const [kind, setKind] = useState<AdminActivityKind | ''>(''),
    [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['admin', 'activity', id, kind, page],
    queryFn: () =>
      adminRequest<AdminActivityPage>(
        `/users/${id}/activity?page=${page}&limit=20${kind ? `&kind=${kind}` : ''}`,
      ),
  });
  return (
    <Card>
      <div className="segmented" role="group" aria-label="Activity type">
        {KINDS.map(([value, name]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => {
              setKind(value);
              setPage(1);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <p className="sub">Finance events show what happened, never amounts or descriptions.</p>
      {query.isPending ? (
        <Skeleton />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.items.length ? (
        <EmptyState icon="history">No activity recorded.</EmptyState>
      ) : (
        <>
          <ul className="timeline">
            {query.data.items.map((e) => (
              <li key={e.id}>
                <span
                  className={`dot ${e.outcome === 'success' ? 'green' : 'red'}`}
                  aria-hidden="true"
                />
                <div>
                  <strong>{e.title}</strong>{' '}
                  {e.outcome !== 'success' && <Pill tone="red">{e.outcome}</Pill>}{' '}
                  {e.byOperator && <Pill tone="purple">Operator</Pill>}
                  <small>
                    {formatDateTime(e.occurredAt)}
                    {e.detail ? ` · ${e.detail}` : ''}
                  </small>
                </div>
              </li>
            ))}
          </ul>
          <div className="toolbar">
            <span className="sub">
              Page {page} · {query.data.total} events
            </span>
            <span className="actions">
              <button
                className="btn secondary small"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <button
                className="btn secondary small"
                disabled={page * 20 >= query.data.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </span>
          </div>
        </>
      )}
    </Card>
  );
}

export function UserPage({ userId, notify }: { userId: string; notify: (s: string) => void }) {
  const { id = '' } = useParams(),
    qc = useQueryClient(),
    [tab, setTab] = useState<(typeof TABS)[number]>('Activity'),
    [action, setAction] = useState<Action | null>(null);
  const detail = useQuery({
    queryKey: ['admin', 'users', id],
    queryFn: () => adminRequest<AdminDetail>(`/users/${id}`),
  });
  if (detail.isPending) return <Skeleton />;
  if (detail.isError)
    return <ErrorState error={detail.error} retry={() => void detail.refetch()} />;
  const { record, related } = detail.data;
  const members = related.find((t) => t.title.startsWith('Memberships'));
  const sessions = related.find((t) => t.title.startsWith('Customer sessions'));
  const self = record.id === userId;
  return (
    <>
      <p>
        <Link to="/admin/users">← All users</Link>
      </p>
      <Card>
        <div className="pageheader">
          <span className="person">
            <Avatar name={String(record.fullName ?? '')} large />
            <span>
              <h1>{String(record.fullName)}</h1>
              <span className="sub">{String(record.email)}</span>
              <small>
                <StatusPill value={String(record.status)} />{' '}
                {record.verified === false && <Pill tone="amber">Unverified</Pill>}{' '}
                {record.passwordResetRequired === true && <Pill tone="amber">Reset required</Pill>}
              </small>
            </span>
          </span>
          <div className="toolbarleft">
            {actions('users', record, userId).map((a) => (
              <button
                key={a.key}
                className={`btn small ${a.key === 'suspend' ? 'danger-outline' : 'secondary'}`}
                onClick={() => setAction(a)}
              >
                {a.name}
              </button>
            ))}
          </div>
        </div>
        {record.status === 'disabled' && (
          <p className="notice danger">
            {record.suspendedUntil
              ? `Suspended until ${formatDateTime(String(record.suspendedUntil))}.`
              : 'Suspended until reactivated.'}{' '}
            {record.suspensionReason ? `Reason: ${String(record.suspensionReason)}` : ''}
          </p>
        )}
        <p className="sub">
          Joined {formatDate(record.createdAt as string | null)} · Last active{' '}
          {cell(record.lastActive)}
        </p>
      </Card>
      <div className="kpis">
        <KpiCard label="Failed sign-ins, 30 days" value={cell(record.failedLogins30d)} />
        <KpiCard label="Live sessions" value={sessions?.total ?? 0} />
        <KpiCard label="Support tickets" value={cell(record.tickets)} />
        <KpiCard
          label="Subscription"
          value={record.subscriptionStatus ? label(String(record.subscriptionStatus)) : '—'}
        />
      </div>
      <div className="segmented" role="tablist" aria-label="Account sections">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={tab}>
        {tab === 'Activity' && <Activity id={id} />}
        {tab === 'Sessions' && (
          <Card>
            {!sessions?.items.length ? (
              <EmptyState>No live sessions.</EmptyState>
            ) : (
              sessions.items.map((s) => (
                <div className="settingsrow" key={String(s.id)}>
                  <span>
                    {cell(s.browser)} on {cell(s.system)}
                    <small className="neutral"> · active {cell(s.createdAt)}</small>
                  </span>
                  {!self && (
                    <button
                      className="btn danger-outline small"
                      onClick={() =>
                        setAction({
                          key: 'revoke_session',
                          name: 'Revoke session',
                          sessionId: String(s.id),
                        })
                      }
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))
            )}
          </Card>
        )}
        {tab === 'Households' && <Card>{members && <DataTable data={members} />}</Card>}
        {tab === 'Subscription' && (
          <Card>
            {record.plan ? (
              <div className="admin-detail">
                <dl>
                  {(
                    [
                      ['Plan', record.plan],
                      ['Status', record.subscriptionStatus],
                      ['Trial ends', record.trialEndsAt],
                      ['Current period ends', record.currentPeriodEnd],
                    ] as const
                  ).map(([name, value]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{cell(value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : (
              <EmptyState>No subscription.</EmptyState>
            )}
          </Card>
        )}
        {tab === 'Support' && (
          <Card>
            <p>
              {cell(record.tickets)} tickets, {cell(record.openTickets)} open.
            </p>
            <Link to="/admin/support">Open the support inbox</Link>
          </Card>
        )}
      </div>
      {action && (
        <ActionForm
          action={action}
          resource="users"
          id={id}
          notify={notify}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            void qc.invalidateQueries({ queryKey: ['admin'] });
          }}
        />
      )}
    </>
  );
}

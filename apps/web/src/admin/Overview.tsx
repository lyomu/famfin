import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AdminOverview } from '@famfin/contracts';
import { Card, EmptyState, ErrorState, KpiCard, kes, Skeleton } from '../components/ui';
import { Donut, Sparkline } from '../components/charts';
import { cents, formatDateTime } from '../format';
import { adminRequest } from './client';
import { label, PageHeading } from './common';
import type { Health } from './Health';

function HealthStrip() {
  const query = useQuery({
    queryKey: ['admin', 'health'],
    queryFn: () => adminRequest<Health>('/health'),
    refetchInterval: 60_000,
  });
  if (!query.data) return null;
  const services: [string, boolean][] = [
    ...Object.entries(query.data.dependencies ?? {}).map(
      ([name, s]) => [label(name), s.ok] as [string, boolean],
    ),
    ['Worker', query.data.worker?.status === 'healthy'],
  ];
  return (
    <Card>
      <div className="health-strip">
        {services.map(([name, ok]) => (
          <span key={name}>
            <span className={`dot ${ok ? 'green' : 'red'}`} />
            {name}: {ok ? 'healthy' : 'needs attention'}
          </span>
        ))}
        <Link to="/admin/health">Service health</Link>
      </div>
    </Card>
  );
}

export function Overview() {
  const [mode, setMode] = useState<'test' | 'live'>('test');
  const query = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => adminRequest<AdminOverview>('/overview'),
  });
  const data = query.data;
  const daily = data?.collectionsDaily?.map((d) => Number(cents(d.amount)) / 100) ?? [];
  return (
    <>
      <PageHeading
        title="Platform overview"
        description="Accounts, subscriptions and operational work needing attention."
      />
      {query.isPending ? (
        <Skeleton />
      ) : query.isError || !data ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <div className="kpis">
            <KpiCard
              label="Users"
              value={data.users}
              detail={`+${data.newUsers} in 7 days`}
              icon="users"
            >
              <Sparkline values={data.usersTrend} label="Users over the last 7 days" />
            </KpiCard>
            <KpiCard
              label="Households"
              value={data.households}
              detail={`+${data.newHouseholds} in 7 days`}
              icon="home"
              tone="purple"
            >
              <Sparkline values={data.householdsTrend} label="Households over the last 7 days" />
            </KpiCard>
            <KpiCard
              label="Collections, 30 days"
              value={kes(data.collections30)}
              detail={`Previous 30 days ${kes(data.collectionsPrevious30)}`}
              icon="coins"
              tone="green"
            >
              <Sparkline values={daily} label="Daily collections over the last 30 days" />
            </KpiCard>
            <KpiCard
              label="Collection rate"
              value={data.collectionRate === null ? '—' : `${data.collectionRate}%`}
              detail="Completed attempts that succeeded, 30 days"
              icon="check"
              tone="amber"
            />
          </div>
          <div className="kpis">
            <KpiCard label="Payment issues" value={data.paymentIssues} icon="alert" tone="amber">
              <Link to="/admin/payments">Review payment attempts</Link>
            </KpiCard>
            <KpiCard label="Privacy requests" value={data.pendingPrivacyRequests} icon="shield">
              <Link to="/admin/privacy">Review requests</Link>
            </KpiCard>
            <KpiCard
              label="Restricted"
              value={data.disabledUsers + data.suspendedHouseholds}
              detail={`${data.disabledUsers} accounts, ${data.suspendedHouseholds} households`}
              icon="lock"
              tone="red"
            />
            <KpiCard
              label="Email"
              value={data.failedEmails}
              detail={`failed · ${data.pendingEmails} queued${data.oldestPendingEmailAt ? ` since ${formatDateTime(data.oldestPendingEmailAt)}` : ''}`}
              icon="bell"
              tone={data.failedEmails ? 'red' : 'green'}
            />
          </div>
          <HealthStrip />
          <div className="grid admin-overview-grid">
            <Card>
              <h2>Subscription states</h2>
              {data.subscriptionStates.length ? (
                <Donut
                  label="Subscriptions by state"
                  items={data.subscriptionStates.map((s) => ({
                    name: label(s.status),
                    value: s.count,
                    display: String(s.count),
                  }))}
                />
              ) : (
                <EmptyState>No subscriptions yet.</EmptyState>
              )}
            </Card>
            <Card>
              <div className="cardhead">
                <h2>Subscription collections</h2>
                <div className="segmented" role="group" aria-label="Payment mode">
                  {(['test', 'live'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={mode === m}
                      onClick={() => setMode(m)}
                    >
                      {label(m)}
                    </button>
                  ))}
                </div>
              </div>
              {mode === 'test' ? (
                <>
                  <p className="sub">All test / sandbox payments</p>
                  <div className="amount">{kes(data.testCollections)}</div>
                </>
              ) : (
                <EmptyState icon="coins" title="No live collections">
                  Live billing has not been enabled.
                </EmptyState>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}

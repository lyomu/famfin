import { useQuery } from '@tanstack/react-query';
import { Card, ErrorState, Skeleton } from '../components/ui';
import { adminRequest } from './client';
import { cell, label, PageHeading } from './common';

export type Health = {
  status: string;
  observedAt: string;
  dependencies: Record<string, { ok: boolean; latencyMs: number }>;
  worker: { status: string; lastSeenAt: string | null };
  outbox: { pending: number; oldestAt: string | null };
  reconciliation: { pending: number; oldestAt: string | null };
};
export function HealthPage() {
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

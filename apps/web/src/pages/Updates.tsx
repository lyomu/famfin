import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Notice, Page } from '@famfin/contracts';
import { request, errorText } from '../api/client';
import { PageHeader, Card, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { Icon } from '../components/DesignIcon';
import { Pagination } from './Support';

export function UpdateBanner() {
  const notices = useQuery({
    queryKey: ['notices-banner'],
    queryFn: () => request<Page<Notice>>('/announcements?limit=1'),
    refetchInterval: 60_000,
    retry: false,
  });
  return notices.data?.total ? (
    <p className="notice">
      <Link to="/updates">{notices.data.items[0]?.title} · View updates</Link>
    </p>
  ) : null;
}
export function UpdatesPage() {
  const qc = useQueryClient(),
    [page, setPage] = useState(1),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const notices = useQuery({
    queryKey: ['notices', page],
    queryFn: () => request<Page<Notice>>(`/announcements?page=${page}&limit=25`),
    refetchInterval: 60_000,
    retry: false,
  });
  async function dismiss(id: string) {
    setBusy(true);
    setError('');
    try {
      await request(`/announcements/${id}/dismiss`, { method: 'POST' });
      setPage(1);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['notices'] }),
        qc.invalidateQueries({ queryKey: ['notices-banner'] }),
      ]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="communications">
      <PageHeader
        label="Preferences"
        title="Product updates"
        description={
          <>
            Notices from FamFin. Dismissal applies to your account only.{' '}
            <Link to="/settings">Manage email preferences</Link>
          </>
        }
      />
      {error && <p role="alert">{error}</p>}
      {notices.isPending ? (
        <Skeleton />
      ) : notices.isError ? (
        <ErrorState error={notices.error} retry={() => void notices.refetch()} />
      ) : (
        <>
          {notices.data.items.length ? (
            notices.data.items.map((n) => (
              <Card key={n.id}>
                <div className="person">
                  <span className="tile" aria-hidden="true">
                    <Icon name="bell" />
                  </span>
                  <h2>{n.title}</h2>
                </div>
                <p className="communication-text">{n.body}</p>
                <button
                  className="btn secondary small"
                  disabled={busy}
                  onClick={() => void dismiss(n.id)}
                >
                  Dismiss {n.title}
                </button>
              </Card>
            ))
          ) : (
            <EmptyState icon="bell" title="No current notices.">
              Product news from FamFin appears here.
            </EmptyState>
          )}
          <Pagination page={page} total={notices.data.total} change={setPage} />
        </>
      )}
    </div>
  );
}
export function UnsubscribePage() {
  const [state, setState] = useState(''),
    [busy, setBusy] = useState(false);
  const params = new URLSearchParams(window.location.hash.slice(1));
  async function confirm() {
    setBusy(true);
    setState('');
    try {
      await request(
        '/announcements/unsubscribe',
        {
          method: 'POST',
          body: JSON.stringify({
            userId: params.get('userId'),
            campaignId: params.get('campaignId'),
            token: params.get('token'),
          }),
        },
        false,
      );
      setState(
        'You are unsubscribed from product updates. Security and billing messages remain enabled.',
      );
      window.history.replaceState(null, '', '/unsubscribe');
    } catch (e) {
      setState(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="main auth-main">
      <Card>
        <h1>Unsubscribe from product updates</h1>
        <p>
          Stop optional product-update emails. Your security and billing messages remain enabled.
        </p>
        {state ? (
          <p role="status">{state}</p>
        ) : (
          <button className="btn" disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Updating…' : 'Confirm unsubscribe'}
          </button>
        )}
        <p>
          <Link to="/settings">Open notification settings</Link>
        </p>
      </Card>
    </main>
  );
}

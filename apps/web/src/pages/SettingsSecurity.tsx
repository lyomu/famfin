import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorText } from '../api/client';
import { changePassword, revokeSession, sessions } from '../api/settings';
import { ErrorState, FormField, PasswordInput, Pill, Skeleton } from '../components/ui';
import { formatDateTime } from '../format';

const device = (agent: string | null) => {
  const browser = /Edg\//.test(agent ?? '')
    ? 'Edge'
    : /Firefox\//.test(agent ?? '')
      ? 'Firefox'
      : /Chrome\/|CriOS/.test(agent ?? '')
        ? 'Chrome'
        : /Safari\//.test(agent ?? '')
          ? 'Safari'
          : 'Browser';
  const system = /Android/.test(agent ?? '')
    ? 'Android'
    : /iPhone|iPad/.test(agent ?? '')
      ? 'iOS'
      : /Windows/.test(agent ?? '')
        ? 'Windows'
        : /Mac OS/.test(agent ?? '')
          ? 'macOS'
          : /Linux/.test(agent ?? '')
            ? 'Linux'
            : 'unknown system';
  return `${browser} on ${system}`;
};

export function SecurityCard({ notify }: { notify: (s: string) => void }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['sessions'], queryFn: sessions, retry: false });
  const [current, setCurrent] = useState(''),
    [next, setNext] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      notify('Password changed. Other sessions were signed out.');
      await qc.invalidateQueries({ queryKey: ['sessions'] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card" aria-labelledby="security-title">
      <h2 id="security-title">Password &amp; sessions</h2>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Current password">
            {(id) => (
              <PasswordInput
                id={id}
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="New password">
            {(id) => (
              <PasswordInput
                id={id}
                autoComplete="new-password"
                minLength={10}
                value={next}
                onChange={(e) => setNext(e.target.value)}
                required
              />
            )}
          </FormField>
        </div>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="settings-footer">
          <button className="btn secondary" disabled={busy}>
            Change password
          </button>
        </div>
      </form>
      <h3>Signed-in devices</h3>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : (
        list.data.map((s) => (
          <div className="settingsrow" key={s.id}>
            <span>
              {device(s.userAgent)}
              <small className="neutral"> · active {formatDateTime(s.lastRefreshedAt)}</small>
            </span>
            {s.current ? (
              <Pill tone="green">This device</Pill>
            ) : (
              <button
                className="btn danger-outline small"
                onClick={() =>
                  void revokeSession(s.id)
                    .then(() => qc.invalidateQueries({ queryKey: ['sessions'] }))
                    .catch((e) => notify(errorText(e)))
                }
              >
                Sign out
              </button>
            )}
          </div>
        ))
      )}
    </section>
  );
}

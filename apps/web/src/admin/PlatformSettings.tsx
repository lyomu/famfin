import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import type { DisplayCurrency, PlatformSettingsView } from '@famfin/contracts';
import { errorText } from '../api/client';
import { Card, PasswordInput } from '../components/ui';
import { formatDateTime } from '../format';
import { adminRequest } from './client';
import { PageHeading } from './common';

/** Settings are read and written only after a fresh password confirmation. */
export function PlatformSettingsPage({ notify }: { notify: (s: string) => void }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState(''),
    [unlocked, setUnlocked] = useState(false),
    [currency, setCurrency] = useState<DisplayCurrency>('KES'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const query = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => adminRequest<PlatformSettingsView>('/settings'),
    enabled: unlocked,
    gcTime: 0,
  });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminRequest('/auth/reauthenticate', { password });
      setPassword('');
      if (!unlocked) {
        const current = await adminRequest<PlatformSettingsView>('/settings');
        setCurrency(current.currency);
        setUnlocked(true);
      } else {
        const saved = await adminRequest<PlatformSettingsView>('/settings', { currency });
        qc.setQueryData(['admin', 'settings'], saved);
        notify('Settings saved.');
      }
    } catch (err) {
      setPassword('');
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="Settings"
        description="Platform-wide choices that affect every customer."
      />
      <Card>
        <form className="admin-form" onSubmit={(e) => void submit(e)}>
          {unlocked && (
            <>
              <div className="field">
                <label htmlFor="currency">Display currency</label>
                <select
                  id="currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as DisplayCurrency)}
                >
                  <option value="KES">KES — Kenyan shilling</option>
                  <option value="USD">USD — US dollar</option>
                </select>
              </div>
              <p className="notice warn">
                This only changes the label on household amounts. Nothing is converted: KES 1,250
                will read USD 1,250. Plans, invoices and M-Pesa charges stay in KES.
              </p>
              {query.data?.updatedBy && (
                <p className="sub">
                  Last changed by {query.data.updatedBy}, {formatDateTime(query.data.updatedAt)}
                </p>
              )}
            </>
          )}
          <div className="field">
            <label htmlFor="settings-password">Confirm your password</label>
            <PasswordInput
              id="settings-password"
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
            {busy ? 'Please wait…' : unlocked ? 'Save settings' : 'Unlock settings'}
          </button>
        </form>
      </Card>
    </>
  );
}

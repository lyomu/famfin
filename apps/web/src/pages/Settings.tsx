import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { download, errorText, fieldErrorsOf } from '../api/client';
import { household, renameHousehold } from '../api/households';
import {
  dataRequests,
  patchPreferences,
  patchProfile,
  preferences,
  submitDataRequest,
} from '../api/settings';
import type { Preferences } from '../api/settings';
import { ErrorState, Skeleton } from '../components/ui';

export function SettingsPage({
  hid,
  role,
  user,
  signout,
  householdName,
  canRename,
}: {
  hid: string;
  role: string;
  user: { fullName: string; email: string };
  signout: () => void;
  householdName: string;
  canRename: boolean;
}) {
  const qc = useQueryClient();
  const pref = useQuery({ queryKey: ['preferences'], queryFn: preferences, retry: false });
  const requests = useQuery({ queryKey: ['data-requests'], queryFn: dataRequests, retry: false });
  const home = useQuery({
    queryKey: ['household', hid],
    queryFn: household,
    enabled: !!hid && canRename,
    retry: false,
  });
  const [name, setName] = useState(user.fullName);
  const [houseName, setHouseName] = useState(householdName);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  useEffect(() => setName(user.fullName), [user.fullName]);
  useEffect(() => {
    if (home.data) setHouseName(home.data.name);
  }, [home.data]);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError('');
    setMessage('');
    setFields({});
    try {
      await action();
      setMessage(success);
    } catch (e) {
      setError(errorText(e));
      setFields(fieldErrorsOf(e));
    } finally {
      setBusy(false);
    }
  }
  function saveProfile(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) {
      setFields({ fullName: 'Enter a name of 1 to 100 characters.' });
      return;
    }
    void run(async () => {
      await patchProfile(trimmed);
      await qc.invalidateQueries({ queryKey: ['me'] });
    }, 'Profile saved.');
  }
  function saveHousehold(e: FormEvent) {
    e.preventDefault();
    const trimmed = houseName.trim();
    if (!trimmed || trimmed.length > 100) {
      setFields({ name: 'Enter a name of 1 to 100 characters.' });
      return;
    }
    void run(async () => {
      await renameHousehold(trimmed);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['household', hid] }),
        qc.invalidateQueries({ queryKey: ['me'] }),
      ]);
    }, 'Household name saved.');
  }
  const toggle =
    (key: 'billReminders' | 'budgetAlerts' | 'productUpdates') => (checked: boolean) => {
      void run(async () => {
        await patchPreferences({ [key]: checked } as Partial<Preferences>);
        await qc.invalidateQueries({ queryKey: ['preferences'] });
      }, 'Notification preferences saved.');
    };
  async function exportOwnData() {
    await run(async () => {
      const blob = await download('/users/me/export.json');
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'famfin-my-data.json';
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    }, 'Your data export is ready.');
  }
  async function requestErasure() {
    await run(async () => {
      await submitDataRequest('erasure');
      await qc.invalidateQueries({ queryKey: ['data-requests'] });
    }, 'Your erasure request has been recorded for review.');
  }
  const pendingErasure = requests.data?.some((r) => r.type === 'erasure' && r.status === 'pending');
  return (
    <div>
      <div className="toolbar">
        <h1>Settings</h1>
      </div>
      {message && (
        <p role="status" aria-live="polite" className="notice">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      <section className="card" aria-labelledby="profile-title">
        <h2 id="profile-title">Profile</h2>
        <form onSubmit={saveProfile}>
          <div className="formgrid">
            <div className="field">
              <label htmlFor="settings-name">Full name</label>
              <input
                id="settings-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={!!fields.fullName}
                aria-describedby={fields.fullName ? 'settings-name-error' : undefined}
                maxLength={100}
                required
              />
              {fields.fullName && (
                <span id="settings-name-error" role="alert" className="negative">
                  {fields.fullName}
                </span>
              )}
            </div>
            <div className="field">
              <label htmlFor="settings-email">Email</label>
              <input id="settings-email" value={user.email} readOnly />
            </div>
          </div>
          <p>
            <button className="btn" disabled={busy}>
              Save profile
            </button>
          </p>
        </form>
      </section>
      <section className="card" aria-labelledby="notifications-title">
        <h2 id="notifications-title">Notifications</h2>
        {pref.isPending ? (
          <Skeleton />
        ) : pref.isError ? (
          <ErrorState error={pref.error} retry={() => void pref.refetch()} />
        ) : (
          <>
            {(
              [
                [
                  'billReminders',
                  'Bill reminders',
                  'Email for unpaid bills three days before and on the due date.',
                ],
                [
                  'budgetAlerts',
                  'Budget alerts',
                  'Email when monthly category spending reaches 80% or 100%.',
                ],
                [
                  'productUpdates',
                  'Product updates',
                  'Opt in to product news. No product updates are sent yet.',
                ],
              ] as const
            ).map(([key, label, description]) => (
              <div className="settingsrow" key={key}>
                <div>
                  <strong>{label}</strong>
                  <div className="sub">{description}</div>
                </div>
                <label>
                  <span className="sr-only">{label}</span>
                  <input
                    type="checkbox"
                    checked={pref.data[key]}
                    disabled={busy}
                    onChange={(e) => toggle(key)(e.target.checked)}
                  />
                </label>
              </div>
            ))}
            <div className="settingsrow">
              <div>
                <strong>Billing and security emails</strong>
                <div className="sub">Required notices are always on.</div>
              </div>
              <span className="pill">Always on</span>
            </div>
          </>
        )}
      </section>
      {hid && (
        <section className="card" aria-labelledby="household-settings-title">
          <h2 id="household-settings-title">Household</h2>
          {!canRename || (role !== 'owner' && role !== 'administrator') ? (
            <div className="settingsrow">
              <div>
                <strong>Household name</strong>
                <div className="sub">
                  Household changes are available to owners and administrators while edits are
                  allowed.
                </div>
              </div>
              <span>{householdName}</span>
            </div>
          ) : home.isPending ? (
            <Skeleton />
          ) : home.isError ? (
            <ErrorState error={home.error} retry={() => void home.refetch()} />
          ) : (
            <form onSubmit={saveHousehold}>
              <div className="field">
                <label htmlFor="settings-household">Household name</label>
                <input
                  id="settings-household"
                  value={houseName}
                  onChange={(e) => setHouseName(e.target.value)}
                  maxLength={100}
                  required
                  aria-invalid={!!fields.name}
                  aria-describedby={fields.name ? 'settings-household-error' : undefined}
                />
                {fields.name && (
                  <span id="settings-household-error" role="alert" className="negative">
                    {fields.name}
                  </span>
                )}
              </div>
              <p>
                <button className="btn" disabled={busy}>
                  Save household
                </button>
              </p>
            </form>
          )}
        </section>
      )}
      <section className="card" aria-labelledby="privacy-title">
        <h2 id="privacy-title">Your data</h2>
        <p>Download your profile and household membership details.</p>
        <p>
          <button className="btn secondary" disabled={busy} onClick={() => void exportOwnData()}>
            Download my data
          </button>
        </p>
        {role === 'owner' && (
          <p className="sub">Full household financial export is available in Reports.</p>
        )}
        <p className="sub" style={{ marginTop: '16px' }}>
          Request erasure of your personal account data. This is recorded for review, not performed
          automatically — someone will follow up before anything is deleted.
        </p>
        {pendingErasure ? (
          <p className="sub">Your erasure request is pending review.</p>
        ) : (
          <button className="btn secondary" disabled={busy} onClick={() => void requestErasure()}>
            Request account erasure
          </button>
        )}
      </section>
      <section className="card">
        <h2>Session</h2>
        <button className="btn secondary" onClick={signout}>
          Sign out of this device
        </button>
      </section>
    </div>
  );
}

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
import { ErrorState, PageHeader, Skeleton } from '../components/ui';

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
  const initials = user.fullName
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <div className="settings-page">
      <PageHeader
        label="Preferences"
        title="Settings"
        description="Manage your profile, household, notifications and data."
      />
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
      <section className="settings-section" aria-labelledby="profile-title">
        <div className="settings-intro">
          <h2 id="profile-title">Profile</h2>
          <p>How your name appears to other members of your household.</p>
        </div>
        <form className="card settings-card" onSubmit={saveProfile}>
          <div className="settings-body">
            <div className="settings-person">
              <span className="settings-avatar" aria-hidden="true">
                {initials}
              </span>
              <div>
                <strong>{user.fullName}</strong>
                <span>{user.email}</span>
              </div>
            </div>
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
          </div>
          <div className="settings-footer">
            <button className="btn" disabled={busy}>
              Save profile
            </button>
          </div>
        </form>
      </section>
      {hid && (
        <section className="settings-section" aria-labelledby="household-settings-title">
          <div className="settings-intro">
            <h2 id="household-settings-title">Household</h2>
            <p>The name everyone in this household sees.</p>
          </div>
          {!canRename || (role !== 'owner' && role !== 'administrator') ? (
            <div className="card settings-card">
              <div className="settings-item">
                <div>
                  <strong>{householdName}</strong>
                  <p>
                    Household changes are available to owners and administrators while edits are
                    allowed.
                  </p>
                </div>
              </div>
            </div>
          ) : home.isPending ? (
            <Skeleton />
          ) : home.isError ? (
            <ErrorState error={home.error} retry={() => void home.refetch()} />
          ) : (
            <form className="card settings-card" onSubmit={saveHousehold}>
              <div className="settings-body">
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
              </div>
              <div className="settings-footer">
                <button className="btn" disabled={busy}>
                  Save household
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      <section className="settings-section" aria-labelledby="notifications-title">
        <div className="settings-intro">
          <h2 id="notifications-title">Notifications</h2>
          <p>Choose which emails FamFin sends you.</p>
        </div>
        <div className="card settings-card">
          {pref.isPending ? (
            <div className="settings-body">
              <Skeleton />
            </div>
          ) : pref.isError ? (
            <div className="settings-body">
              <ErrorState error={pref.error} retry={() => void pref.refetch()} />
            </div>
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
                    'Receive optional FamFin product announcements by email.',
                  ],
                ] as const
              ).map(([key, label, description]) => (
                <div className="settings-item" key={key}>
                  <div>
                    <strong>{label}</strong>
                    <p>{description}</p>
                  </div>
                  <label className="switch">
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
              <div className="settings-item">
                <div>
                  <strong>Billing and security emails</strong>
                  <p>Required notices are always on.</p>
                </div>
                <span className="pill">Always on</span>
              </div>
            </>
          )}
        </div>
      </section>
      <section className="settings-section" aria-labelledby="privacy-title">
        <div className="settings-intro">
          <h2 id="privacy-title">Privacy &amp; data</h2>
          <p>Take a copy of your data, or ask for it to be erased.</p>
        </div>
        <div className="card settings-card">
          <div className="settings-item stack">
            <div>
              <strong>Export your data</strong>
              <p>
                Your profile and household membership details.
                {role === 'owner' && ' Full household financial export is available in Reports.'}
              </p>
            </div>
            <button className="btn secondary" disabled={busy} onClick={() => void exportOwnData()}>
              Download my data
            </button>
          </div>
          <div className="settings-item stack">
            <div>
              <strong>Erase your account data</strong>
              <p>
                This is recorded for review, not performed automatically. Someone will follow up
                before anything is deleted.
              </p>
              {pendingErasure && <p>Your erasure request is pending review.</p>}
            </div>
            {!pendingErasure && (
              <button className="btn danger" disabled={busy} onClick={() => void requestErasure()}>
                Request account erasure
              </button>
            )}
          </div>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="session-title">
        <div className="settings-intro">
          <h2 id="session-title">Session</h2>
          <p>Your sign-in on this browser.</p>
        </div>
        <div className="card settings-card">
          <div className="settings-item stack">
            <div>
              <strong>This device</strong>
              <p>You will need your password to sign in again.</p>
            </div>
            <button className="btn secondary" onClick={signout}>
              Sign out of this device
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

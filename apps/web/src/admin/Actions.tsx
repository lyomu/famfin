import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminCell, AdminResource } from '@famfin/contracts';
import { errorText } from '../api/client';
import { Modal, PasswordInput } from '../components/ui';
import { adminRequest } from './client';

export type Action = { key: string; name: string; sessionId?: string };

export function actions(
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

/** Every corrective action needs a reason and the founder's password; suspending also a typed word. */
export function ActionForm({
  action,
  resource,
  id,
  onClose,
  onDone,
  notify,
}: {
  action: Action;
  resource: AdminResource;
  id: string;
  onClose: () => void;
  onDone: () => void;
  notify: (s: string) => void;
}) {
  const [reason, setReason] = useState(''),
    [password, setPassword] = useState(''),
    [evidence, setEvidence] = useState(''),
    [duration, setDuration] = useState('indefinite'),
    [notifyUser, setNotifyUser] = useState(true),
    [requireReset, setRequireReset] = useState(false),
    [typed, setTyped] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const suspend = action.key === 'suspend';
  const account = resource === 'users';
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminRequest('/auth/reauthenticate', { password });
      setPassword('');
      await adminRequest(`/${resource}/${id}/actions`, {
        action: action.key,
        reason,
        ...(evidence ? { evidenceReference: evidence } : {}),
        ...(suspend && account ? { duration, notify: notifyUser } : {}),
        ...(action.key === 'revoke_sessions' && requireReset ? { requireReset: true } : {}),
        ...(action.sessionId ? { sessionId: action.sessionId } : {}),
      });
      notify(action.key === 'retry' ? 'Operation queued for processing.' : 'Operation recorded.');
      onDone();
    } catch (e) {
      setPassword('');
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={action.name} onClose={onClose}>
      <form className="admin-form" onSubmit={(e) => void submit(e)}>
        {resource === 'households' && suspend && (
          <p className="notice warn">
            Finance access will be restricted. This does not cancel or refund the subscription.
          </p>
        )}
        {account && suspend && (
          <p className="notice warn">The account is signed out everywhere at once.</p>
        )}
        {action.key === 'complete_external' && (
          <p className="notice">
            Record this only after approved fulfillment has been completed outside this console. No
            data is deleted by this action.
          </p>
        )}
        {account && suspend && (
          <>
            <div className="field">
              <label htmlFor="admin-duration">Duration</label>
              <select
                id="admin-duration"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              >
                <option value="24h">24 hours</option>
                <option value="7d">7 days</option>
                <option value="30d">30 days</option>
                <option value="indefinite">Until reactivated</option>
              </select>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={notifyUser}
                onChange={(e) => setNotifyUser(e.target.checked)}
              />
              Email the account holder (the reason is not included)
            </label>
          </>
        )}
        {action.key === 'revoke_sessions' && (
          <label className="check">
            <input
              type="checkbox"
              checked={requireReset}
              onChange={(e) => setRequireReset(e.target.checked)}
            />
            Require a password reset before the next sign-in
          </label>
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
        {action.key === 'complete_external' && (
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
        {suspend && (
          <div className="field">
            <label htmlFor="admin-typed">Type SUSPEND to confirm</label>
            <input
              id="admin-typed"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="admin-confirm-password">Confirm your password</label>
          <PasswordInput
            id="admin-confirm-password"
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
          <button
            className={`btn ${suspend ? 'danger' : ''}`}
            disabled={busy || (suspend && typed !== 'SUSPEND')}
          >
            {busy ? 'Recording…' : 'Confirm'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

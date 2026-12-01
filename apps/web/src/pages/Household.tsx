import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  acceptTransfer,
  cancelTransfer,
  closeHousehold,
  declineTransfer,
  household,
  initiateTransfer,
  invite,
  invitations,
  members,
  patchMember,
  pendingTransfer,
  removeMember,
  renameHousehold,
  revokeInvite,
} from '../api/households';
import type { Member, Invitation } from '../api/households';
import { errorText, fieldErrorsOf } from '../api/client';
import {
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormField,
  kes,
  Modal,
  Pill,
  Skeleton,
} from '../components/ui';
import { canManage } from './finance-shared';
type Props = {
  hid: string;
  role: string;
  notify: (s: string) => void;
  userId: string;
  userEmail: string;
  refreshUser: () => void;
};
export function HouseholdPage({ hid, role, notify, userId, userEmail, refreshUser }: Props) {
  const qc = useQueryClient(),
    [inviting, setInviting] = useState(false),
    [editing, setEditing] = useState<Member | null>(null),
    [removing, setRemoving] = useState<Member | null>(null),
    [revoking, setRevoking] = useState<Invitation | null>(null),
    [renaming, setRenaming] = useState(false),
    [transferring, setTransferring] = useState(false),
    [closing, setClosing] = useState(false),
    [pending, setPending] = useState(false);
  const home = useQuery({ queryKey: ['household', hid], queryFn: household }),
    people = useQuery({ queryKey: ['members', hid], queryFn: members }),
    pendingInvites = useQuery({
      queryKey: ['invitations', hid],
      queryFn: invitations,
      enabled: canManage(role),
    }),
    transfer = useQuery({ queryKey: ['ownership-transfer', hid], queryFn: pendingTransfer });
  async function respondToTransfer(accept: boolean) {
    if (!transfer.data) return;
    setPending(true);
    try {
      if (accept) await acceptTransfer(transfer.data.id);
      else await declineTransfer(transfer.data.id);
      void qc.invalidateQueries({ queryKey: ['ownership-transfer', hid] });
      void qc.invalidateQueries({ queryKey: ['household', hid] });
      refreshUser();
      notify(accept ? 'You are now the household Owner' : 'Transfer declined');
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function cancelPendingTransfer() {
    if (!transfer.data) return;
    setPending(true);
    try {
      await cancelTransfer(transfer.data.id);
      void qc.invalidateQueries({ queryKey: ['ownership-transfer', hid] });
      notify('Transfer canceled');
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function remove() {
    if (!removing) return;
    setPending(true);
    try {
      await removeMember(removing.id);
      void qc.invalidateQueries({ queryKey: ['members', hid] });
      notify('Member removed');
      setRemoving(null);
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function revoke() {
    if (!revoking) return;
    setPending(true);
    try {
      await revokeInvite(revoking.id);
      void qc.invalidateQueries({ queryKey: ['invitations', hid] });
      notify('Invitation revoked');
      setRevoking(null);
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className="toolbar">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>Household</h1>
          <p className="sub">Members and shared financial responsibilities.</p>
        </div>
        {canManage(role) && (
          <div className="toolbarleft">
            <button className="btn secondary" onClick={() => setRenaming(true)}>
              Rename household
            </button>
            <button className="btn" onClick={() => setInviting(true)}>
              Invite member
            </button>
          </div>
        )}
      </div>
      {transfer.data && transfer.data.toUserId === userId && (
        <Card>
          <h2>Ownership transfer offered to you</h2>
          <p>
            {transfer.data.fromName} offered to make you the Owner of this household. Accepting
            changes who can manage billing and membership immediately.
          </p>
          <div className="modalactions">
            <button
              className="btn secondary"
              disabled={pending}
              onClick={() => void respondToTransfer(false)}
            >
              Decline
            </button>
            <button className="btn" disabled={pending} onClick={() => void respondToTransfer(true)}>
              Accept and become Owner
            </button>
          </div>
        </Card>
      )}
      {role === 'owner' && (
        <Card>
          <h2>Ownership &amp; closure</h2>
          {transfer.data ? (
            <div className="settingsrow">
              <div>
                <strong>Transfer pending</strong>
                <div className="sub">Offered to {transfer.data.toName}</div>
              </div>
              <button
                className="btn danger small"
                disabled={pending}
                onClick={() => void cancelPendingTransfer()}
              >
                Cancel transfer
              </button>
            </div>
          ) : (
            <p>
              <button className="btn secondary" onClick={() => setTransferring(true)}>
                Transfer ownership
              </button>
            </p>
          )}
          <p className="sub">
            Closing restricts all access to this household immediately. Export any records you need
            first from Reports.
          </p>
          <button className="btn danger" onClick={() => setClosing(true)}>
            Close household
          </button>
        </Card>
      )}
      <Card>
        <div className="cardhead">
          <h2>Household members</h2>
          {home.data && <Pill>{home.data.name}</Pill>}
        </div>
        {people.isPending ? (
          <Skeleton />
        ) : people.isError ? (
          <ErrorState error={people.error} retry={() => void people.refetch()} />
        ) : people.data.length === 0 ? (
          <EmptyState>No members yet.</EmptyState>
        ) : (
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Relationship</th>
                  <th>Role</th>
                  <th>Monthly contribution</th>
                  <th>Joined</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {people.data.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.name}</strong>
                      {m.email && <div className="sub">{m.email}</div>}
                    </td>
                    <td>{m.relationship ?? '—'}</td>
                    <td>{m.role}</td>
                    <td>{kes(m.monthlyContribution)}</td>
                    <td>{m.joinedAt.slice(0, 10)}</td>
                    <td>
                      {canManage(role) && m.role !== 'owner' && (
                        <>
                          <button className="btn secondary small" onClick={() => setEditing(m)}>
                            Edit
                          </button>{' '}
                          <button className="btn danger small" onClick={() => setRemoving(m)}>
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {canManage(role) && (
        <Card>
          <h2>Pending invitations</h2>
          {pendingInvites.isPending ? (
            <Skeleton />
          ) : pendingInvites.isError ? (
            <ErrorState error={pendingInvites.error} retry={() => void pendingInvites.refetch()} />
          ) : pendingInvites.data.length === 0 ? (
            <EmptyState>No pending invitations.</EmptyState>
          ) : (
            pendingInvites.data.map((i) => (
              <div className="settingsrow" key={i.id}>
                <div>
                  <strong>{i.email}</strong>
                  <div className="sub">
                    {i.role} · expires {i.expiresAt.slice(0, 10)}
                  </div>
                </div>
                <button className="btn danger small" onClick={() => setRevoking(i)}>
                  Revoke
                </button>
              </div>
            ))
          )}
        </Card>
      )}
      {inviting && (
        <InviteForm hid={hid} close={() => setInviting(false)} notify={notify} qc={qc} />
      )}
      {editing && (
        <MemberForm
          member={editing}
          hid={hid}
          self={editing.email === userEmail}
          close={() => setEditing(null)}
          notify={notify}
          qc={qc}
        />
      )}
      {renaming && home.data && (
        <RenameForm
          name={home.data.name}
          hid={hid}
          close={() => setRenaming(false)}
          notify={notify}
          qc={qc}
          refreshUser={refreshUser}
        />
      )}
      {removing && (
        <ConfirmDialog
          title="Remove member"
          description={`Remove ${removing.name} from this household? Access ends immediately.`}
          onClose={() => setRemoving(null)}
          onConfirm={() => void remove()}
          pending={pending}
        />
      )}
      {revoking && (
        <ConfirmDialog
          title="Revoke invitation"
          description={`Revoke the invitation for ${revoking.email}?`}
          onClose={() => setRevoking(null)}
          onConfirm={() => void revoke()}
          pending={pending}
        />
      )}
      {transferring && people.data && (
        <TransferForm
          members={people.data.filter((m) => m.role !== 'owner')}
          hid={hid}
          close={() => setTransferring(false)}
          notify={notify}
          qc={qc}
        />
      )}
      {closing && home.data && (
        <CloseForm
          name={home.data.name}
          close={() => setClosing(false)}
          notify={notify}
          refreshUser={refreshUser}
        />
      )}
    </>
  );
}
function InviteForm({
  hid,
  close,
  notify,
  qc,
}: {
  hid: string;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [email, setEmail] = useState(''),
    [role, setRole] = useState<'administrator' | 'contributor' | 'viewer'>('contributor'),
    [relationship, setRelationship] = useState(''),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await invite({ email, role, ...(relationship ? { relationship } : {}) });
      void qc.invalidateQueries({ queryKey: ['invitations', hid] });
      notify('Invitation queued by email');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title="Invite member" onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Email" error={fields.email}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.email}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Role" error={fields.role}>
            {(id, desc) => (
              <select
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.role}
                value={role}
                onChange={(e) => setRole(e.target.value as typeof role)}
              >
                <option value="administrator">Administrator</option>
                <option value="contributor">Contributor</option>
                <option value="viewer">Viewer</option>
              </select>
            )}
          </FormField>
          <FormField label="Relationship (optional)" error={fields.relationship}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.relationship}
                maxLength={60}
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
              />
            )}
          </FormField>
        </div>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="modalactions">
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
          <button className="btn" disabled={pending}>
            {pending ? 'Sending…' : 'Send invitation'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function MemberForm({
  member,
  hid,
  self,
  close,
  notify,
  qc,
}: {
  member: Member;
  hid: string;
  self: boolean;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [role, setRole] = useState<'administrator' | 'contributor' | 'viewer'>(
      member.role === 'owner' ? 'viewer' : member.role,
    ),
    [relationship, setRelationship] = useState(member.relationship ?? ''),
    [monthlyContribution, setMonthlyContribution] = useState(member.monthlyContribution),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await patchMember(member.id, {
        ...(self ? {} : { role }),
        relationship,
        monthlyContribution,
      });
      void qc.invalidateQueries({ queryKey: ['members', hid] });
      notify('Member updated');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={`Edit ${member.name}`} onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Role" error={fields.role}>
            {(id, desc) => (
              <select
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.role}
                disabled={self}
                value={role}
                onChange={(e) => setRole(e.target.value as typeof role)}
              >
                <option value="administrator">Administrator</option>
                <option value="contributor">Contributor</option>
                <option value="viewer">Viewer</option>
              </select>
            )}
          </FormField>
          <FormField label="Relationship" error={fields.relationship}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.relationship}
                maxLength={60}
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
              />
            )}
          </FormField>
          <FormField label="Monthly contribution (KES)" error={fields.monthlyContribution}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.monthlyContribution}
                inputMode="decimal"
                value={monthlyContribution}
                onChange={(e) => setMonthlyContribution(e.target.value)}
              />
            )}
          </FormField>
        </div>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="modalactions">
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
          <button className="btn" disabled={pending}>
            {pending ? 'Saving…' : 'Save member'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function RenameForm({
  name,
  hid,
  close,
  notify,
  qc,
  refreshUser,
}: {
  name: string;
  hid: string;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
  refreshUser: () => void;
}) {
  const [value, setValue] = useState(name),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await renameHousehold(value);
      void qc.invalidateQueries({ queryKey: ['household', hid] });
      refreshUser();
      notify('Household renamed');
      close();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title="Rename household" onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <FormField label="Household name">
          {(id) => (
            <input
              id={id}
              maxLength={100}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              required
            />
          )}
        </FormField>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="modalactions">
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
          <button className="btn" disabled={pending}>
            {pending ? 'Saving…' : 'Save name'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function TransferForm({
  members: candidates,
  hid,
  close,
  notify,
  qc,
}: {
  members: Member[];
  hid: string;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [toUserId, setToUserId] = useState(candidates[0]?.userId ?? ''),
    [password, setPassword] = useState(''),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await initiateTransfer({ toUserId, password });
      void qc.invalidateQueries({ queryKey: ['ownership-transfer', hid] });
      notify('Ownership transfer offered; it takes effect only once accepted');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title="Transfer ownership" onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <p>
          The person you choose becomes Owner only after they accept. You become an Administrator at
          that point.
        </p>
        <div className="formgrid">
          <FormField label="New owner" error={fields.toUserId}>
            {(id, desc) => (
              <select
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.toUserId}
                value={toUserId}
                onChange={(e) => setToUserId(e.target.value)}
                required
              >
                {candidates.length === 0 && <option value="">No eligible members</option>}
                {candidates.map((m) => (
                  <option key={m.id} value={m.userId}>
                    {m.name}
                    {m.email ? ` (${m.email})` : ''}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="Current password" error={fields.password}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.password}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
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
        <div className="modalactions">
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
          <button className="btn" disabled={pending || !toUserId}>
            {pending ? 'Sending…' : 'Offer ownership'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function CloseForm({
  name,
  close,
  notify,
  refreshUser,
}: {
  name: string;
  close: () => void;
  notify: (s: string) => void;
  refreshUser: () => void;
}) {
  const [password, setPassword] = useState(''),
    [confirmName, setConfirmName] = useState(''),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await closeHousehold({ password, confirmName });
      refreshUser();
      notify('Household closed');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title="Close household" onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <p role="alert" className="negative">
          This restricts access for every member immediately. Records are retained under the data
          retention schedule, not deleted, but nobody can use this household in the app again.
          Export anything you need from Reports first.
        </p>
        <div className="formgrid">
          <FormField label="Current password" error={fields.password}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.password}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label={`Type "${name}" to confirm`} error={fields.confirmName}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.confirmName}
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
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
        <div className="modalactions">
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
          <button className="btn danger" disabled={pending || confirmName !== name}>
            {pending ? 'Closing…' : 'Close household'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

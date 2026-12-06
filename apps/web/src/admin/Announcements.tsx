// Extends the existing founder console with its table, form and confirmation-dialog patterns.
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Announcement, AnnouncementPreview, Page } from '@famfin/contracts';
import { adminRequest } from './client';
import { errorText } from '../api/client';
import { Card, EmptyState, ErrorState, FormField, Modal, Skeleton } from '../components/ui';
import { Pagination } from '../pages/Support';

function nairobiInput(date: string | Date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(date))
    .replace(' ', 'T');
}
function state(row: Announcement) {
  if (row.status !== 'published') return row.status;
  if (new Date(row.expiresAt).getTime() <= Date.now()) return 'expired';
  return new Date(row.startsAt).getTime() > Date.now() ? 'scheduled' : 'published';
}
export function AnnouncementsPage() {
  const previewTrigger = useRef<HTMLElement | null>(null);
  const qc = useQueryClient(),
    [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null);
  const [title, setTitle] = useState(''),
    [body, setBody] = useState('');
  const [startsAt, setStartsAt] = useState(''),
    [expiresAt, setExpiresAt] = useState(''),
    [emailEnabled, setEmailEnabled] = useState(false);
  const [preview, setPreview] = useState<AnnouncementPreview | null>(null),
    [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState('');
  const list = useQuery({
    queryKey: ['admin-announcements', page],
    queryFn: () => adminRequest<Page<Announcement>>(`/announcements?page=${page}&limit=25`),
    retry: false,
  });
  function edit(row: Announcement | 'new') {
    setEditing(row);
    setError('');
    setSuccess('');
    setPreview(null);
    setTitle(row === 'new' ? '' : row.title);
    setBody(row === 'new' ? '' : row.body);
    setEmailEnabled(row === 'new' ? false : row.emailEnabled);
    setStartsAt(nairobiInput(row === 'new' ? new Date() : row.startsAt));
    setExpiresAt(
      nairobiInput(row === 'new' ? new Date(Date.now() + 7 * 86400_000) : row.expiresAt),
    );
  }
  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await action();
      await qc.invalidateQueries({ queryKey: ['admin-announcements'] });
      setSuccess(message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const payload = {
        title: title.trim(),
        body: body.trim(),
        startsAt: `${startsAt}:00+03:00`,
        expiresAt: `${expiresAt}:00+03:00`,
        emailEnabled,
        ...(editing && editing !== 'new' ? { version: editing.version } : {}),
      };
      const saved = await adminRequest<Announcement>(
        editing && editing !== 'new' ? `/announcements/${editing.id}/draft` : '/announcements',
        payload,
      );
      setEditing(saved);
    }, 'Draft saved. Preview it before publication.');
  }
  async function showPreview(row: Announcement) {
    previewTrigger.current = document.activeElement as HTMLElement;
    await run(async () => {
      setPreview(await adminRequest<AnnouncementPreview>(`/announcements/${row.id}/preview`, {}));
      setPassword('');
    }, 'Preview ready.');
  }
  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!preview) return;
    await run(async () => {
      try {
        await adminRequest('/auth/reauthenticate', { password });
        await adminRequest(`/announcements/${preview.announcement.id}/publish`, {
          previewToken: preview.previewToken,
          confirmed: true,
        });
        setPreview(null);
        setEditing(null);
      } finally {
        setPassword('');
      }
    }, 'Announcement published or scheduled.');
  }
  return (
    <div className="communications">
      <div className="toolbar">
        <div>
          <h1>Announcements</h1>
          <p className="sub">
            In-app notices and optional product-update emails.{' '}
            <Link to="/admin/emails">Review delivery status and eligible retries</Link>.
          </p>
        </div>
        {!editing && (
          <button className="btn" onClick={() => edit('new')}>
            New announcement
          </button>
        )}
      </div>
      {!preview && error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {success && <p role="status">{success}</p>}
      {editing ? (
        <Card>
          <h2>{editing === 'new' ? 'New draft' : 'Edit draft'}</h2>
          <form onSubmit={(event) => void save(event)}>
            <FormField label="Title">
              {(id) => (
                <input
                  id={id}
                  required
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="Message (plain text)">
              {(id) => (
                <textarea
                  id={id}
                  required
                  maxLength={5000}
                  rows={8}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="Starts at (Nairobi time)">
              {(id) => (
                <input
                  id={id}
                  type="datetime-local"
                  required
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="Expires at (Nairobi time)">
              {(id) => (
                <input
                  id={id}
                  type="datetime-local"
                  required
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              )}
            </FormField>
            <label>
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
              />{' '}
              Also email active, verified users opted into product updates
            </label>
            <p className="sub">
              The eligible audience is frozen when you confirm publication. Delivery checks consent
              again. Development uses local Mailpit. Production email broadcasts need separate
              approval.
            </p>
            <div className="toolbarleft">
              <button className="btn" disabled={busy || !title.trim() || !body.trim()}>
                Save draft
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                Back to announcements
              </button>
            </div>
          </form>
          <p className="sub">Preview uses the saved draft. Save any changes first.</p>
          {editing !== 'new' && (
            <button
              className="btn secondary"
              disabled={busy}
              onClick={() => void showPreview(editing)}
            >
              Preview saved draft
            </button>
          )}
        </Card>
      ) : (
        <Card>
          {list.isPending ? (
            <Skeleton />
          ) : list.isError ? (
            <ErrorState error={list.error} retry={() => void list.refetch()} />
          ) : (
            <>
              {list.data.items.length ? (
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Title</th>
                        <th>Status</th>
                        <th>Starts (Nairobi)</th>
                        <th>Expiry (Nairobi)</th>
                        <th>Channel</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.data.items.map((row) => (
                        <tr key={row.id}>
                          <td>{row.title}</td>
                          <td>{state(row)}</td>
                          <td>
                            {new Date(row.startsAt).toLocaleString('en-KE', {
                              timeZone: 'Africa/Nairobi',
                            })}
                          </td>
                          <td>
                            {new Date(row.expiresAt).toLocaleString('en-KE', {
                              timeZone: 'Africa/Nairobi',
                            })}
                          </td>
                          <td>{row.emailEnabled ? 'In-app + opt-in email' : 'In-app'}</td>
                          <td>
                            <div className="toolbarleft">
                              {row.status === 'draft' && (
                                <>
                                  <button
                                    className="btn secondary small"
                                    disabled={busy}
                                    onClick={() => edit(row)}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    className="btn secondary small"
                                    disabled={busy}
                                    onClick={() => void showPreview(row)}
                                  >
                                    Preview
                                  </button>
                                </>
                              )}
                              {row.status === 'published' && (
                                <button
                                  className="btn secondary small"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(
                                      () => adminRequest(`/announcements/${row.id}/cancel`, {}),
                                      'Canceled. Unsent messages will be skipped.',
                                    )
                                  }
                                >
                                  Cancel publication
                                </button>
                              )}
                              {row.status !== 'archived' && (
                                <button
                                  className="btn secondary small"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(
                                      () => adminRequest(`/announcements/${row.id}/archive`, {}),
                                      'Announcement archived.',
                                    )
                                  }
                                >
                                  Archive
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState>No announcements yet.</EmptyState>
              )}
              <Pagination page={page} total={list.data.total} change={setPage} />
            </>
          )}
        </Card>
      )}
      {preview && (
        <Modal
          title="Preview and confirm publication"
          onClose={() => {
            if (!busy) {
              setPreview(null);
              setPassword('');
              setError('');
              requestAnimationFrame(() => previewTrigger.current?.focus());
            }
          }}
        >
          <div className="communication-preview">
            <h2>{preview.announcement.title}</h2>
            <p className="communication-text">{preview.announcement.body}</p>
          </div>
          <p>
            Starts:{' '}
            {new Date(preview.announcement.startsAt).toLocaleString('en-KE', {
              timeZone: 'Africa/Nairobi',
            })}
            . Expires:{' '}
            {new Date(preview.announcement.expiresAt).toLocaleString('en-KE', {
              timeZone: 'Africa/Nairobi',
            })}{' '}
            (Nairobi).
          </p>
          <p>
            {preview.announcement.emailEnabled
              ? `Email is enabled. Currently ${preview.recipientCount} eligible recipients; eligibility is frozen at confirmation and checked again before sending. Every email includes an unsubscribe link.`
              : 'In-app notice only.'}
          </p>
          {!preview.emailAvailable && preview.announcement.emailEnabled && (
            <p role="alert">
              Production email publication requires separate approval and is disabled.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <form onSubmit={(event) => void publish(event)}>
            <FormField label="Founder password to confirm">
              {(id) => (
                <input
                  id={id}
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </FormField>
            <button
              className="btn"
              disabled={
                busy || !password || (!preview.emailAvailable && preview.announcement.emailEnabled)
              }
            >
              {busy ? 'Publishing…' : 'Confirm publication'}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

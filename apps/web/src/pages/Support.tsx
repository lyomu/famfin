// Extends FamFin's existing Operate surfaces: shared typography, tables, controls and theme.
// The ticket list leads to a private chronological thread; all submitted content stays plain text.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Page, TicketSummary, TicketThread } from '@famfin/contracts';
import { request, errorText } from '../api/client';
import { adminRequest } from '../admin/client';
import { formatDateTime } from '../format';
import {
  PageHeader,
  Card,
  EmptyState,
  ErrorState,
  FormField,
  Pill,
  Skeleton,
} from '../components/ui';

const CATEGORIES = ['account', 'billing', 'transactions', 'household', 'other'] as const;
const statusTone = (s: string) =>
  s === 'resolved' ? 'green' : s === 'awaiting_customer' ? 'amber' : '';
const statusLabel = (s: string) =>
  ({ open: 'Open', awaiting_customer: 'Awaiting customer', resolved: 'Resolved' })[s] ?? s;
export function Pagination({
  page,
  total,
  limit = 25,
  change,
}: {
  page: number;
  total: number;
  limit?: number;
  change: (page: number) => void;
}) {
  return (
    <div className="toolbar communication-pagination">
      <span>
        Page {page} of {Math.max(1, Math.ceil(total / limit))}
      </span>
      <div className="toolbarleft">
        <button
          className="btn secondary small"
          disabled={page <= 1}
          onClick={() => change(page - 1)}
        >
          Previous
        </button>
        <button
          className="btn secondary small"
          disabled={page * limit >= total}
          onClick={() => change(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
export function SupportPage({ founder = false }: { founder?: boolean }) {
  const qc = useQueryClient(),
    [params, setParams] = useSearchParams();
  const ticket = params.get('ticket'),
    [page, setPage] = useState(1),
    [messagePage, setMessagePage] = useState(1);
  const [filter, setFilter] = useState(''),
    [creating, setCreating] = useState(false);
  const [subject, setSubject] = useState(''),
    [body, setBody] = useState(''),
    [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState('');
  const scope = founder ? 'founder-support' : 'customer-support';
  function call<T>(path: string, payload?: unknown) {
    return founder
      ? adminRequest<T>(`/support${path}`, payload)
      : request<T>(
          `/support/tickets${path}`,
          payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) },
        );
  }
  const list = useQuery({
    queryKey: [scope, 'list', page, filter],
    queryFn: () =>
      call<Page<TicketSummary>>(`?page=${page}&limit=25${filter ? `&status=${filter}` : ''}`),
    retry: false,
  });
  const thread = useQuery({
    queryKey: [scope, ticket, messagePage],
    queryFn: () => call<TicketThread>(`/${ticket}?page=${messagePage}&limit=25`),
    enabled: !!ticket,
    retry: false,
  });
  function open(id: string | null) {
    setParams(id ? { ticket: id } : {});
    setMessagePage(1);
    setBody('');
    setError('');
    setSuccess('');
    setCreating(false);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      if (ticket) {
        await call(`/${ticket}/messages`, { body: body.trim() });
        setBody('');
        const total = (thread.data?.messages.total ?? 0) + 1;
        setMessagePage(Math.ceil(total / 25));
      } else {
        const result = await call<{ id: string }>('', {
          subject: subject.trim(),
          body: body.trim(),
          ...(category ? { category } : {}),
        });
        open(result.id);
        setSubject('');
      }
      await qc.invalidateQueries({ queryKey: [scope] });
      setSuccess('Message sent.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function state(status: string) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await call(`/${ticket}/state`, { status });
      await qc.invalidateQueries({ queryKey: [scope] });
      setSuccess('Ticket status updated.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="communications">
      <PageHeader
        label={founder ? 'Platform workspace' : 'Preferences'}
        title="Support"
        description={`Private conversations between you and ${founder ? 'each customer' : 'the FamFin founder'}.`}
      >
        {!ticket && !creating && (
          <select
            className="select"
            aria-label="Ticket status"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {['open', 'awaiting_customer', 'resolved'].map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        )}
        {!founder && !ticket && !creating && (
          <button
            className="btn"
            onClick={() => {
              setCreating(true);
              setError('');
              setSuccess('');
            }}
          >
            New ticket
          </button>
        )}
      </PageHeader>
      <p className="notice warn">
        Please leave out passwords, verification codes and sensitive financial details.
      </p>
      {error && (
        <p role="alert" className="notice danger">
          {error}
        </p>
      )}
      {success && <p role="status">{success}</p>}
      {ticket ? (
        <>
          <button className="btn secondary small" onClick={() => open(null)}>
            Back to tickets
          </button>
          {thread.isPending ? (
            <Skeleton />
          ) : thread.isError ? (
            <ErrorState error={thread.error} retry={() => void thread.refetch()} />
          ) : (
            <>
              <Card>
                <div className="cardhead">
                  <h2>{thread.data.subject}</h2>
                  <span className="actions">
                    {thread.data.category && <Pill tone="grey">{thread.data.category}</Pill>}
                    <Pill tone={statusTone(thread.data.status)}>
                      {statusLabel(thread.data.status)}
                    </Pill>
                  </span>
                </div>
                <ol className="support-thread" aria-label="Conversation messages">
                  {thread.data.messages.items.map((m) => (
                    <li key={m.id}>
                      <div className="toolbar">
                        <strong>
                          {m.authorKind === 'founder' ? 'FamFin founder' : 'Customer'}
                        </strong>
                        <time dateTime={m.createdAt}>{formatDateTime(m.createdAt)}</time>
                      </div>
                      <p className="communication-text">{m.body}</p>
                    </li>
                  ))}
                </ol>
                <Pagination
                  page={messagePage}
                  total={thread.data.messages.total}
                  change={setMessagePage}
                />
              </Card>
              {founder && (
                <div className="toolbarleft" aria-label="Change ticket status">
                  {['open', 'awaiting_customer', 'resolved'].map((s) => (
                    <button
                      key={s}
                      className="btn secondary small"
                      disabled={busy || s === thread.data.status}
                      onClick={() => void state(s)}
                    >
                      Mark {statusLabel(s).toLowerCase()}
                    </button>
                  ))}
                </div>
              )}
              <Card>
                <h2>Reply</h2>
                <p className="sub">
                  {founder
                    ? 'Your reply will mark this ticket Awaiting customer.'
                    : 'Your reply will reopen this ticket.'}
                </p>
                <form onSubmit={(e) => void submit(e)}>
                  <FormField label="Message">
                    {(id) => (
                      <textarea
                        id={id}
                        required
                        maxLength={5000}
                        rows={5}
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                      />
                    )}
                  </FormField>
                  <button className="btn" disabled={busy || !body.trim()}>
                    {busy ? 'Sending…' : 'Send reply'}
                  </button>
                </form>
              </Card>
            </>
          )}
        </>
      ) : creating ? (
        <Card>
          <h2>New support ticket</h2>
          <form onSubmit={(e) => void submit(e)}>
            <FormField label="Subject">
              {(id) => (
                <input
                  id={id}
                  required
                  maxLength={160}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="Category (optional)">
              {(id) => (
                <select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Choose a category</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c[0]!.toUpperCase() + c.slice(1)}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
            <FormField label="Message">
              {(id) => (
                <textarea
                  id={id}
                  required
                  maxLength={5000}
                  rows={7}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              )}
            </FormField>
            <div className="toolbarleft">
              <button className="btn" disabled={busy || !subject.trim() || !body.trim()}>
                {busy ? 'Sending…' : 'Send ticket'}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setCreating(false);
                  setBody('');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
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
                  <table className="table stacked">
                    <thead>
                      <tr>
                        <th>Subject</th>
                        <th>Status</th>
                        <th>Updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.data.items.map((t) => (
                        <tr key={t.id}>
                          <td data-label="Subject">
                            <button className="text-button" onClick={() => open(t.id)}>
                              {t.subject}
                            </button>
                            {t.category && (
                              <div>
                                <Pill tone="grey">{t.category}</Pill>
                              </div>
                            )}
                          </td>
                          <td data-label="Status">
                            <Pill tone={statusTone(t.status)}>{statusLabel(t.status)}</Pill>
                          </td>
                          <td data-label="Updated">{formatDateTime(t.updatedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState icon="lifebuoy" title="No support tickets yet.">
                  {founder ? 'Customer messages appear here.' : 'Start one if you need help.'}
                </EmptyState>
              )}
              <Pagination page={page} total={list.data.total} change={setPage} />
            </>
          )}
        </Card>
      )}
    </div>
  );
}

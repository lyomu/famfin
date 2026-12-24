import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { FormEvent } from 'react';
import {
  budgets,
  copyPreviousBudgets,
  createBudget,
  deleteBudget,
  patchBudget,
} from './api/budgets';
import type { Budget } from './api/budgets';
import { categories, createCategory, patchCategory } from './api/categories';
import { errorText, fieldErrorsOf } from './api/client';
import {
  createTransaction,
  deleteTransaction,
  patchTransaction,
  transactions,
} from './api/transactions';
import type { Transaction, TransactionBody } from './api/transactions';
import {
  PageHeader,
  Card,
  DeleteDialog,
  EmptyState,
  ErrorState,
  FormField,
  IconButton,
  KpiCard,
  money,
  Modal,
  Pill,
  ProgressBar,
  Skeleton,
  todayNairobi,
} from './components/ui';
import { Icon } from './components/DesignIcon';
import { CategoryTile } from './components/category';
import { budgetTone } from './components/budget';
import { currencyCode, formatDate, formatMonth, shiftMonth } from './format';
type Props = { hid: string; role: string; notify: (message: string) => void };
const canManage = (role: string) => role === 'owner' || role === 'administrator';
const canCreate = (role: string) => role !== 'viewer';
const monthToday = () => `${todayNairobi().slice(0, 7)}-01`;
const invalidateFinance = (qc: ReturnType<typeof useQueryClient>) =>
  void qc.invalidateQueries({
    predicate: (q) =>
      ['transactions', 'budgets', 'summary', 'goals', 'debts', 'bills'].includes(
        String(q.queryKey[0]),
      ),
  });

export function TransactionsPage({ hid, role, notify }: Props) {
  const [searchParams] = useSearchParams();
  const routeQuery = searchParams.get('q') ?? '';
  const qc = useQueryClient();
  const [type, setType] = useState(''),
    [categoryId, setCategoryId] = useState(''),
    [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') ?? ''),
    [debounced, setDebounced] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [page, setPage] = useState(1),
    [editing, setEditing] = useState<Transaction | null | false>(false),
    [deleting, setDeleting] = useState<Transaction | null>(null),
    [pending, setPending] = useState(false);
  useEffect(() => {
    setQ(routeQuery);
    setPage(1);
  }, [routeQuery]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  const cats = useQuery({ queryKey: ['categories', hid], queryFn: () => categories() });
  const filters = {
    ...(type ? { type } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(debounced ? { q: debounced } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    page: String(page),
    limit: '25',
  };
  const list = useQuery({
    queryKey: ['transactions', hid, filters],
    queryFn: () => transactions(filters),
  });
  const chips: [string, () => void][] = [];
  if (type) chips.push([type === 'expense' ? 'Expenses' : 'Income', () => setType('')]);
  if (categoryId)
    chips.push([
      cats.data?.find((c) => c.id === categoryId)?.name ?? 'Category',
      () => setCategoryId(''),
    ]);
  if (q)
    chips.push([
      `“${q}”`,
      () => {
        setQ('');
        setDebounced('');
      },
    ]);
  if (from) chips.push([`From ${formatDate(from)}`, () => setFrom('')]);
  if (to) chips.push([`To ${formatDate(to)}`, () => setTo('')]);
  async function remove() {
    if (!deleting) return;
    setPending(true);
    try {
      await deleteTransaction(deleting.id);
      notify('Transaction deleted');
      setDeleting(null);
      invalidateFinance(qc);
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <PageHeader title="Transactions">
        {canCreate(role) && (
          <button className="btn" onClick={() => setEditing(null)}>
            Add transaction
          </button>
        )}
      </PageHeader>
      <Card>
        <div className="toolbarleft filters">
          <input
            className="search"
            aria-label="Search descriptions"
            placeholder="Search transactions"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <select
            className="select"
            aria-label="Type"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setCategoryId('');
              setPage(1);
            }}
          >
            <option value="">All types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
          </select>
          <select
            className="select"
            aria-label="Category"
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            {cats.data
              ?.filter((c) => !type || c.type === type)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <label>
            From{' '}
            <input
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            To{' '}
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
            />
          </label>
        </div>
        {chips.length > 0 && (
          <div className="chips">
            {chips.map(([label, clear]) => (
              <span className="chip" key={label}>
                {label}
                <button
                  type="button"
                  aria-label={`Remove filter ${label}`}
                  onClick={() => {
                    clear();
                    setPage(1);
                  }}
                >
                  ×
                </button>
              </span>
            ))}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setType('');
                setCategoryId('');
                setQ('');
                setDebounced('');
                setFrom('');
                setTo('');
                setPage(1);
              }}
            >
              Clear filters
            </button>
            {list.data && <span className="sub">{list.data.total} results</span>}
          </div>
        )}
        {list.isPending ? (
          <Skeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState icon="swap">No transactions match these filters.</EmptyState>
        ) : (
          <>
            <div className="tablewrap">
              <table className="table stacked">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th>Type</th>
                    <th>Method</th>
                    <th className="num">Amount</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((t) => (
                    <tr key={t.id}>
                      <td data-label="Date">{formatDate(t.date)}</td>
                      <td data-label="Description">{t.description}</td>
                      <td data-label="Category">{t.categoryName}</td>
                      <td data-label="Type">
                        <Pill tone={t.type === 'income' ? 'green' : 'amber'}>{t.type}</Pill>
                      </td>
                      <td data-label="Method">
                        <Pill tone="grey">{t.method}</Pill>
                      </td>
                      <td data-label="Amount" className="num">
                        <strong className={t.type === 'income' ? 'positive' : ''}>
                          {t.type === 'income' ? '+' : '−'} {money(t.amount)}
                        </strong>
                      </td>
                      <td data-label="Actions">
                        <div className="actions">
                          {t.canEdit && (
                            <>
                              <IconButton label="Edit" icon="edit" onClick={() => setEditing(t)} />
                              <IconButton
                                label="Delete"
                                icon="trash"
                                danger
                                onClick={() => setDeleting(t)}
                              />
                            </>
                          )}
                          {t.linked && (
                            <button
                              type="button"
                              className="icon-button"
                              aria-label="Why this is locked"
                              data-tip={`Recorded from a ${t.source?.type === 'bill_payment' ? 'bill' : 'loan repayment'}. Reverse it there to change it.`}
                              onClick={() =>
                                notify(
                                  `Recorded from a ${t.source?.type === 'bill_payment' ? 'bill payment' : 'loan repayment'}. Reverse it there to change it.`,
                                )
                              }
                            >
                              <Icon name="lock" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="toolbar">
              <span className="sub">
                Page {page} · {list.data.total} transactions
              </span>
              <div>
                <button
                  className="btn secondary small"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>{' '}
                <button
                  className="btn secondary small"
                  disabled={page * 25 >= list.data.total}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </Card>
      {editing !== false && (
        <TransactionForm
          hid={hid}
          initial={editing}
          close={() => setEditing(false)}
          notify={notify}
        />
      )}
      {deleting && (
        <DeleteDialog
          title="Delete transaction"
          description={`Delete “${deleting.description}” (${money(deleting.amount)})? This cannot be undone.`}
          onClose={() => setDeleting(null)}
          onConfirm={() => void remove()}
          pending={pending}
        />
      )}
    </>
  );
}

export function TransactionForm({
  hid,
  initial,
  close,
  notify,
  startType = 'expense',
}: {
  hid: string;
  initial: Transaction | null;
  startType?: 'expense' | 'income';
  close: () => void;
  notify: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [type, setType] = useState<'expense' | 'income'>(initial?.type ?? startType),
    [amount, setAmount] = useState(initial?.amount ?? ''),
    [description, setDescription] = useState(initial?.description ?? ''),
    [categoryId, setCategoryId] = useState(initial?.categoryId ?? ''),
    [method, setMethod] = useState(initial?.method ?? 'M-Pesa'),
    [date, setDate] = useState(initial?.date ?? todayNairobi()),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  // One key per opened form: a retry of the SAME submission (e.g. after a timeout) is a safe replay,
  // while a new form gets a new key. A failed attempt stores nothing server-side, so reuse is safe.
  const key = useState(() => crypto.randomUUID())[0];
  const [fields, setFields] = useState<Record<string, string>>({});
  const cats = useQuery({ queryKey: ['categories', hid], queryFn: () => categories() });
  async function save(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError('');
    setFields({});
    try {
      if (initial) {
        // Only send what changed, so an unrelated edit never re-validates (say) an archived category.
        const changes: Partial<TransactionBody> = {};
        if (amount !== initial.amount) changes.amount = amount;
        if (description !== initial.description) changes.description = description;
        if (categoryId !== initial.categoryId) changes.categoryId = categoryId;
        if (method !== initial.method) changes.method = method;
        if (date !== initial.date) changes.date = date;
        if (Object.keys(changes).length > 0) await patchTransaction(initial.id, changes);
      } else {
        const body: TransactionBody = { type, amount, description, categoryId, method, date };
        await createTransaction(body, key);
      }
      invalidateFinance(qc);
      notify('Transaction saved');
      close();
    } catch (e) {
      setError(errorText(e));
      setFields(fieldErrorsOf(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={initial ? 'Edit transaction' : 'Add transaction'} onClose={close}>
      <form onSubmit={(e) => void save(e)}>
        <div className="formgrid">
          <FormField label="Type" error={fields.type}>
            {(id, err) => (
              <select
                id={id}
                aria-describedby={err}
                value={type}
                disabled={!!initial}
                onChange={(e) => {
                  setType(e.target.value as 'expense' | 'income');
                  setCategoryId('');
                }}
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
            )}
          </FormField>
          <FormField label={`Amount (${currencyCode()})`} error={fields.amount}>
            {(id, err) => (
              <input
                id={id}
                aria-describedby={err}
                aria-invalid={err ? true : undefined}
                inputMode="decimal"
                pattern="[0-9]{1,12}(\.[0-9]{1,2})?"
                title="Digits with at most 2 decimal places, for example 1250.50"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Description" error={fields.description}>
            {(id, err) => (
              <input
                id={id}
                aria-describedby={err}
                aria-invalid={err ? true : undefined}
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Category" error={fields.categoryId}>
            {(id, err) => (
              <select
                id={id}
                aria-describedby={err}
                aria-invalid={err ? true : undefined}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                <option value="">Choose category</option>
                {initial && !cats.data?.some((c) => c.id === initial.categoryId) && (
                  <option value={initial.categoryId}>{initial.categoryName} (archived)</option>
                )}
                {cats.data
                  ?.filter((c) => c.type === type)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            )}
          </FormField>
          <FormField label="Method" error={fields.method}>
            {(id, err) => (
              <select
                id={id}
                aria-describedby={err}
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="Date" error={fields.date}>
            {(id, err) => (
              <input
                id={id}
                aria-describedby={err}
                aria-invalid={err ? true : undefined}
                type="date"
                min="2000-01-01"
                max="2100-12-31"
                value={date}
                onChange={(e) => setDate(e.target.value)}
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
          <button className="btn" disabled={pending}>
            {pending ? 'Saving…' : 'Save transaction'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BudgetsPage({ hid, role, notify }: Props) {
  const qc = useQueryClient();
  const [month, setMonth] = useState(monthToday()),
    [editing, setEditing] = useState<Budget | null | false>(false),
    [deleting, setDeleting] = useState<Budget | null>(null),
    [pending, setPending] = useState(false),
    [manageCats, setManageCats] = useState(false),
    [byUse, setByUse] = useState(false);
  const list = useQuery({ queryKey: ['budgets', hid, month], queryFn: () => budgets(month) });
  async function remove() {
    if (!deleting) return;
    setPending(true);
    try {
      await deleteBudget(deleting.id);
      notify('Budget deleted');
      setDeleting(null);
      invalidateFinance(qc);
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function copyLast() {
    setPending(true);
    try {
      const { copied } = await copyPreviousBudgets(month);
      notify(copied ? `Copied ${copied} budget${copied === 1 ? '' : 's'}` : 'Nothing new to copy');
      invalidateFinance(qc);
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  const items = [...(list.data?.items ?? [])];
  if (byUse) items.sort((a, b) => Number(b.percentUsed) - Number(a.percentUsed));
  return (
    <>
      <PageHeader title="Budgets">
        <IconButton
          label="Previous month"
          icon="left"
          onClick={() => setMonth(shiftMonth(month, -1))}
        />
        <label>
          <span className="sr-only">Month</span>
          <input
            type="month"
            value={month.slice(0, 7)}
            onChange={(e) => {
              if (e.target.value) setMonth(`${e.target.value}-01`);
            }}
          />
        </label>
        <IconButton
          label="Next month"
          icon="chevron"
          onClick={() => setMonth(shiftMonth(month, 1))}
        />
        {canManage(role) && (
          <>
            <button className="btn secondary" disabled={pending} onClick={() => void copyLast()}>
              Copy last month
            </button>
            <button className="btn secondary" onClick={() => setManageCats(true)}>
              Manage categories
            </button>
            <button className="btn" onClick={() => setEditing(null)}>
              Add budget
            </button>
          </>
        )}
      </PageHeader>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : (
        <>
          <div className="kpis three">
            <KpiCard label="Allocated" value={money(list.data.totals.allocated)} icon="wallet" />
            <KpiCard label="Spent" value={money(list.data.totals.spent)} icon="swap" tone="amber" />
            <KpiCard
              label="Remaining"
              value={money(list.data.totals.remaining)}
              icon="coins"
              tone={list.data.totals.remaining.startsWith('-') ? 'red' : 'green'}
            />
          </div>
          <Card>
            <div className="cardhead">
              <h2>{formatMonth(month)}</h2>
              <label className="check">
                <input
                  type="checkbox"
                  checked={byUse}
                  onChange={(e) => setByUse(e.target.checked)}
                />
                Sort by % used
              </label>
            </div>
            {items.length === 0 ? (
              <EmptyState icon="wallet" title="No budgets for this month yet.">
                Add one, or copy last month’s allocations.
              </EmptyState>
            ) : (
              items.map((b) => (
                <div className="progressrow" key={b.id}>
                  <div className="progressmeta">
                    <span className="person">
                      <CategoryTile name={b.categoryName} />
                      <strong>{b.categoryName}</strong>
                      {b.over && <Pill tone="red">Over budget</Pill>}
                    </span>
                    <span className="actions">
                      <span>
                        {money(b.spent)} of {money(b.allocated)} · {b.percentUsed}%
                      </span>
                      {canManage(role) && (
                        <>
                          <IconButton label="Edit" icon="edit" onClick={() => setEditing(b)} />
                          <IconButton
                            label="Delete"
                            icon="trash"
                            danger
                            onClick={() => setDeleting(b)}
                          />
                        </>
                      )}
                    </span>
                  </div>
                  <ProgressBar
                    value={b.percentUsed}
                    tone={budgetTone(Number(b.percentUsed), b.over)}
                    label={`${b.categoryName} budget used`}
                  />
                </div>
              ))
            )}
          </Card>
        </>
      )}
      {editing !== false && (
        <BudgetForm
          hid={hid}
          month={month}
          initial={editing}
          close={() => setEditing(false)}
          notify={notify}
        />
      )}
      {deleting && (
        <DeleteDialog
          title="Delete budget"
          description={`Remove the ${deleting.categoryName} budget for this month? Transactions are kept.`}
          onClose={() => setDeleting(null)}
          onConfirm={() => void remove()}
          pending={pending}
        />
      )}
      {manageCats && (
        <CategoryManager hid={hid} close={() => setManageCats(false)} notify={notify} />
      )}
    </>
  );
}
function BudgetForm({
  hid,
  month,
  initial,
  close,
  notify,
}: {
  hid: string;
  month: string;
  initial: Budget | null;
  close: () => void;
  notify: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? ''),
    [allocated, setAllocated] = useState(initial?.allocated ?? ''),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  const cats = useQuery({ queryKey: ['categories', hid], queryFn: () => categories() });
  const list = useQuery({ queryKey: ['budgets', hid, month], queryFn: () => budgets(month) });
  async function save(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError('');
    setFields({});
    try {
      if (initial) await patchBudget(initial.id, allocated);
      else await createBudget({ categoryId, periodMonth: month, allocated });
      invalidateFinance(qc);
      notify('Budget saved');
      close();
    } catch (error) {
      setError(errorText(error));
      setFields(fieldErrorsOf(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={initial ? 'Edit budget' : 'Add budget'} onClose={close}>
      <form onSubmit={(e) => void save(e)}>
        <div className="formgrid">
          <FormField label="Expense category" error={fields.categoryId}>
            {(id, err) => (
              <select
                id={id}
                aria-describedby={err}
                value={categoryId}
                disabled={!!initial}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                <option value="">Choose category</option>
                {cats.data
                  ?.filter(
                    (c) =>
                      c.type === 'expense' &&
                      (initial || !list.data?.items.some((b) => b.categoryId === c.id)),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            )}
          </FormField>
          <FormField label={`Allocated (${currencyCode()})`} error={fields.allocated}>
            {(id, err) => (
              <input
                id={id}
                aria-describedby={err}
                aria-invalid={err ? true : undefined}
                inputMode="decimal"
                pattern="[0-9]{1,12}(\.[0-9]{1,2})?"
                title="Digits with at most 2 decimal places, for example 20000"
                value={allocated}
                onChange={(e) => setAllocated(e.target.value)}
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
          <button className="btn" disabled={pending}>
            {pending ? 'Saving…' : 'Save budget'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function CategoryManager({
  hid,
  close,
  notify,
}: {
  hid: string;
  close: () => void;
  notify: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(''),
    [type, setType] = useState<'expense' | 'income'>('expense'),
    [error, setError] = useState(''),
    [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const list = useQuery({ queryKey: ['categories', hid, 'all'], queryFn: () => categories(true) });
  async function run(operation: () => Promise<unknown>): Promise<boolean> {
    try {
      await operation();
      void qc.invalidateQueries({ queryKey: ['categories', hid] });
      void qc.invalidateQueries({ queryKey: ['categories', hid, 'all'] });
      // A rename changes the name shown on existing transactions and budgets.
      invalidateFinance(qc);
      setError('');
      notify('Category saved');
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  return (
    <Modal title="Manage categories" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => createCategory({ name, type })).then((ok) => {
            if (ok) setName('');
          });
        }}
        className="toolbarleft"
      >
        <input
          className="search"
          aria-label="New category name"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <select
          className="select"
          aria-label="Category type"
          value={type}
          onChange={(e) => setType(e.target.value as 'expense' | 'income')}
        >
          <option value="expense">Expense</option>
          <option value="income">Income</option>
        </select>
        <button className="btn">Add</button>
      </form>
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : (
        list.data.map((c) => (
          <div className="settingsrow" key={c.id}>
            {renaming?.id === c.id ? (
              <form
                className="toolbarleft"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => patchCategory(c.id, { name: renaming.name })).then((ok) => {
                    if (ok) setRenaming(null);
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setRenaming(null);
                  }
                }}
              >
                <input
                  className="search"
                  aria-label={`New name for ${c.name}`}
                  value={renaming.name}
                  maxLength={60}
                  autoFocus
                  required
                  onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                />
                <button className="btn small">Save name</button>
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => setRenaming(null)}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <span>
                  {c.name}{' '}
                  <small>
                    ({c.type}
                    {c.archivedAt ? ', archived' : ''})
                  </small>
                </span>
                <span>
                  <button
                    className="btn secondary small"
                    aria-label={`Rename ${c.name}`}
                    onClick={() => setRenaming({ id: c.id, name: c.name })}
                  >
                    Rename
                  </button>{' '}
                  <button
                    className="btn secondary small"
                    aria-label={`${c.archivedAt ? 'Restore' : 'Archive'} ${c.name}`}
                    onClick={() => void run(() => patchCategory(c.id, { archived: !c.archivedAt }))}
                  >
                    {c.archivedAt ? 'Restore' : 'Archive'}
                  </button>
                </span>
              </>
            )}
          </div>
        ))
      )}
    </Modal>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { budgets, createBudget, deleteBudget, patchBudget } from './api/budgets';
import { bills } from './api/bills';
import type { Budget } from './api/budgets';
import { categories, createCategory, patchCategory } from './api/categories';
import { errorText, fieldErrorsOf } from './api/client';
import { summary } from './api/reports';
import {
  createTransaction,
  deleteTransaction,
  patchTransaction,
  transactions,
} from './api/transactions';
import type { Transaction, TransactionBody } from './api/transactions';
import {
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormField,
  kes,
  Modal,
  ProgressBar,
  Skeleton,
  todayNairobi,
} from './components/ui';
type Props = { hid: string; role: string; notify: (message: string) => void };
const canManage = (role: string) => role === 'owner' || role === 'administrator';
const canCreate = (role: string) => role !== 'viewer';
const monthToday = () => `${todayNairobi().slice(0, 7)}-01`;
const cents = (value: string) => {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
};
const height = (value: string, max: bigint) =>
  `${max === 0n ? 0 : Number((cents(value) * 100n) / max)}%`;
const invalidateFinance = (qc: ReturnType<typeof useQueryClient>) =>
  void qc.invalidateQueries({
    predicate: (q) =>
      ['transactions', 'budgets', 'summary', 'goals', 'debts', 'bills'].includes(
        String(q.queryKey[0]),
      ),
  });

export function Dashboard({ hid, role }: Props) {
  const [period, setPeriod] = useState<'month' | 'all'>('month');
  const report = useQuery({ queryKey: ['summary', hid, period], queryFn: () => summary(period) }),
    recent = useQuery({
      queryKey: ['transactions', hid, 'recent'],
      queryFn: () => transactions({ limit: '5' }),
    }),
    budget = useQuery({
      queryKey: ['budgets', hid, monthToday()],
      queryFn: () => budgets(monthToday()),
    }),
    upcoming = useQuery({
      queryKey: ['bills', hid, 'upcoming-dashboard'],
      queryFn: () => bills({ limit: '4' }),
    });
  const max =
    report.data?.monthly.reduce(
      (m, r) => [cents(r.income), cents(r.expenses), m].reduce((a, b) => (a > b ? a : b)),
      0n,
    ) ?? 0n;
  return (
    <>
      <div className="toolbar">
        <div>
          <div className="eyebrow">Overview</div>
          <h1>Your household at a glance</h1>
        </div>
        <select
          className="select"
          aria-label="Dashboard period"
          value={period}
          onChange={(e) => setPeriod(e.target.value as 'month' | 'all')}
        >
          <option value="month">This month</option>
          <option value="all">All time</option>
        </select>
      </div>
      {report.isPending ? (
        <Skeleton />
      ) : report.isError ? (
        <ErrorState error={report.error} retry={() => void report.refetch()} />
      ) : (
        <>
          <div className="grid stats">
            {(
              [
                ['Income', report.data.income],
                ['Expenses', report.data.expenses],
                ['Net (income − expenses)', report.data.net],
                ['Savings goals', report.data.position.goalsSaved],
              ] as const
            ).map(([label, value]) => (
              <Card key={label}>
                <div className="stathead">
                  {label}
                  <span className="staticon">◎</span>
                </div>
                <div className="amount">{kes(value)}</div>
                <div className="sub">{period === 'month' ? 'This month' : 'All time'}</div>
              </Card>
            ))}
          </div>
          <div className="grid dashgrid">
            <Card>
              <div className="cardhead">
                <h2>Cash flow</h2>
              </div>
              <div className="chart" role="img" aria-label="Six months of income and expenses">
                {report.data.monthly.map((m) => (
                  <div
                    className="barcol"
                    key={m.month}
                    aria-label={`${m.month}: income ${kes(m.income)}, expenses ${kes(m.expenses)}`}
                  >
                    <div
                      className="bar income-bar"
                      style={{ height: height(m.income, max) }}
                      title={`Income ${kes(m.income)}`}
                    />
                    <div
                      className="bar expense-bar"
                      style={{ height: height(m.expenses, max) }}
                      title={`Expenses ${kes(m.expenses)}`}
                    />
                    <span>{m.month.slice(5)}</span>
                  </div>
                ))}
              </div>
              <div className="legend">
                <span>
                  <span className="dot income-dot" />
                  Income
                </span>
                <span>
                  <span className="dot expense-dot" />
                  Expenses
                </span>
              </div>
            </Card>
            <Card>
              <h2>Budget health</h2>
              {budget.isPending ? (
                <Skeleton />
              ) : budget.isError ? (
                <ErrorState error={budget.error} retry={() => void budget.refetch()} />
              ) : budget.data.items.length === 0 ? (
                <EmptyState>No budgets for this month yet.</EmptyState>
              ) : (
                budget.data.items.map((b) => (
                  <div className="progressrow" key={b.id}>
                    <div className="progressmeta">
                      <span>{b.categoryName}</span>
                      <span>
                        {kes(b.spent)} / {kes(b.allocated)}
                      </span>
                    </div>
                    <ProgressBar value={b.percentUsed} label={`${b.categoryName} budget used`} />
                  </div>
                ))
              )}
            </Card>
          </div>
          <div className="grid lowergrid">
            <Card>
              <h2>Recent transactions</h2>
              {recent.isPending ? (
                <Skeleton />
              ) : recent.isError ? (
                <ErrorState error={recent.error} retry={() => void recent.refetch()} />
              ) : recent.data.items.length === 0 ? (
                <EmptyState>No transactions yet.</EmptyState>
              ) : (
                recent.data.items.map((t) => (
                  <div className="transaction" key={t.id}>
                    <span className="ticon">{t.type === 'income' ? '↗' : '↘'}</span>
                    <div className="tinfo">
                      <strong>{t.description}</strong>
                      <span>
                        {t.categoryName} · {t.date}
                      </span>
                    </div>
                    <span className="tamount">{kes(t.amount)}</span>
                  </div>
                ))
              )}
            </Card>
            <Card>
              <h2>Upcoming bills</h2>
              {upcoming.isPending ? (
                <Skeleton />
              ) : upcoming.isError ? (
                <ErrorState error={upcoming.error} retry={() => void upcoming.refetch()} />
              ) : upcoming.data.items.filter((b) => b.status !== 'paid').length === 0 ? (
                <EmptyState>No unpaid bills.</EmptyState>
              ) : (
                upcoming.data.items
                  .filter((b) => b.status !== 'paid')
                  .map((b) => (
                    <div className="transaction" key={b.id}>
                      <div className="tinfo">
                        <strong>{b.name}</strong>
                        <span>
                          {b.dueDate} · {b.status}
                        </span>
                      </div>
                      <span className="tamount">{kes(b.amount)}</span>
                    </div>
                  ))
              )}
            </Card>
          </div>
        </>
      )}
      {!canCreate(role) && <p className="sub">Your role is read-only.</p>}
    </>
  );
}

export function TransactionsPage({ hid, role, notify }: Props) {
  const qc = useQueryClient();
  const [type, setType] = useState(''),
    [categoryId, setCategoryId] = useState(''),
    [q, setQ] = useState(''),
    [debounced, setDebounced] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [page, setPage] = useState(1),
    [editing, setEditing] = useState<Transaction | null | false>(false),
    [deleting, setDeleting] = useState<Transaction | null>(null),
    [pending, setPending] = useState(false);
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
      <div className="toolbar">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>Transactions</h1>
        </div>
        {canCreate(role) && (
          <button className="btn" onClick={() => setEditing(null)}>
            Add transaction
          </button>
        )}
      </div>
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
        {list.isPending ? (
          <Skeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState>No transactions match these filters.</EmptyState>
        ) : (
          <>
            <div className="tablewrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th>Type</th>
                    <th>Method</th>
                    <th>Amount</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((t) => (
                    <tr key={t.id}>
                      <td>{t.date}</td>
                      <td>{t.description}</td>
                      <td>{t.categoryName}</td>
                      <td>{t.type}</td>
                      <td>{t.method}</td>
                      <td>{kes(t.amount)}</td>
                      <td>
                        {t.canEdit && (
                          <>
                            <button className="btn secondary small" onClick={() => setEditing(t)}>
                              Edit
                            </button>{' '}
                            <button className="btn danger small" onClick={() => setDeleting(t)}>
                              Delete
                            </button>
                          </>
                        )}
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
        <ConfirmDialog
          title="Delete transaction"
          onClose={() => setDeleting(null)}
          onConfirm={() => void remove()}
          pending={pending}
        />
      )}
    </>
  );
}

function TransactionForm({
  hid,
  initial,
  close,
  notify,
}: {
  hid: string;
  initial: Transaction | null;
  close: () => void;
  notify: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [type, setType] = useState<'expense' | 'income'>(initial?.type ?? 'expense'),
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
          <FormField label="Amount (KES)" error={fields.amount}>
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
    [manageCats, setManageCats] = useState(false);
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
  return (
    <>
      <div className="toolbar">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>Budgets</h1>
        </div>
        <div className="toolbarleft">
          <label>
            Month{' '}
            <input
              type="month"
              value={month.slice(0, 7)}
              onChange={(e) => {
                if (e.target.value) setMonth(`${e.target.value}-01`);
              }}
            />
          </label>
          {canManage(role) && (
            <>
              <button className="btn secondary" onClick={() => setManageCats(true)}>
                Manage categories
              </button>
              <button className="btn" onClick={() => setEditing(null)}>
                Add budget
              </button>
            </>
          )}
        </div>
      </div>
      <Card>
        <h2>Monthly allocations</h2>
        {list.isPending ? (
          <Skeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : (
          <>
            <div className="grid stats">
              {(
                [
                  ['Allocated', list.data.totals.allocated],
                  ['Spent', list.data.totals.spent],
                  ['Remaining', list.data.totals.remaining],
                ] as const
              ).map(([name, value]) => (
                <div key={name}>
                  <div className="stathead">{name}</div>
                  <div className="amount">{kes(value)}</div>
                </div>
              ))}
            </div>
            {list.data.items.length === 0 ? (
              <EmptyState>No budgets for this month yet.</EmptyState>
            ) : (
              list.data.items.map((b) => (
                <div className="progressrow" key={b.id}>
                  <div className="progressmeta">
                    <strong>{b.categoryName}</strong>
                    <span>
                      {kes(b.spent)} of {kes(b.allocated)} · {b.percentUsed}%
                    </span>
                  </div>
                  <ProgressBar value={b.percentUsed} label={`${b.categoryName} budget used`} />
                  {canManage(role) && (
                    <div className="modalactions">
                      <button className="btn secondary small" onClick={() => setEditing(b)}>
                        Edit
                      </button>
                      <button className="btn danger small" onClick={() => setDeleting(b)}>
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </>
        )}
      </Card>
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
        <ConfirmDialog
          title="Delete budget"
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
          <FormField label="Allocated (KES)" error={fields.allocated}>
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

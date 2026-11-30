import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { categories } from '../api/categories';
import {
  createDebt,
  debts,
  deleteDebt,
  patchDebt,
  repay,
  repayments,
  reverseRepayment,
} from '../api/debts';
import type { Debt, Repayment } from '../api/debts';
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
  todayNairobi,
} from '../components/ui';
import { canManage, invalidateFinance, methodOptions, operationKey } from './finance-shared';
type Props = { hid: string; role: string; notify: (s: string) => void };
export function DebtsPage({ hid, role, notify }: Props) {
  const qc = useQueryClient(),
    [archived, setArchived] = useState(false),
    [edit, setEdit] = useState<Debt | null | false>(false),
    [pay, setPay] = useState<Debt | null>(null),
    [history, setHistory] = useState<Debt | null>(null),
    [remove, setRemove] = useState<Debt | null>(null),
    [pending, setPending] = useState(false);
  const list = useQuery({ queryKey: ['debts', hid, archived], queryFn: () => debts(archived) });
  async function deleteSelected() {
    if (!remove) return;
    setPending(true);
    try {
      await deleteDebt(remove.id);
      notify('Debt deleted');
      setRemove(null);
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
          <h1>Loans & debts</h1>
          <p className="sub">Track outstanding balances and recorded repayments.</p>
        </div>
        <div className="toolbarleft">
          <label>
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />{' '}
            Show archived
          </label>
          {canManage(role) && (
            <button className="btn" onClick={() => setEdit(null)}>
              Add loan
            </button>
          )}
        </div>
      </div>
      <Card>
        <div className="cardhead">
          <h2>Outstanding obligations</h2>
          {list.data && <Pill tone="amber">{kes(list.data.totals.outstanding)} outstanding</Pill>}
        </div>
        {list.isPending ? (
          <Skeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState>No loans or debts yet.</EmptyState>
        ) : (
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Loan / provider</th>
                  <th>Original amount</th>
                  <th>Balance</th>
                  <th>Monthly payment</th>
                  <th>Due date</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.name}</strong>{' '}
                      {d.status === 'paid_off' && <Pill tone="green">Paid off</Pill>}{' '}
                      {d.archived && <Pill tone="amber">Archived</Pill>}
                    </td>
                    <td>{kes(d.original)}</td>
                    <td>{kes(d.balance)}</td>
                    <td>{kes(d.monthlyPayment)}</td>
                    <td>{d.dueDate}</td>
                    <td>
                      <button className="btn secondary small" onClick={() => setHistory(d)}>
                        History
                      </button>{' '}
                      {canManage(role) && (
                        <>
                          <button className="btn secondary small" onClick={() => setEdit(d)}>
                            Edit
                          </button>{' '}
                          <button
                            className="btn secondary small"
                            onClick={() =>
                              void patchDebt(d.id, { archived: !d.archived })
                                .then(() => invalidateFinance(qc))
                                .catch((e) => notify(errorText(e)))
                            }
                          >
                            {d.archived ? 'Restore' : 'Archive'}
                          </button>{' '}
                          {!d.archived && d.status === 'active' && (
                            <button className="btn green small" onClick={() => setPay(d)}>
                              Record repayment
                            </button>
                          )}{' '}
                          <button className="btn danger small" onClick={() => setRemove(d)}>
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
        )}
      </Card>
      {edit !== false && (
        <DebtForm initial={edit} close={() => setEdit(false)} notify={notify} qc={qc} />
      )}
      {pay && (
        <RepaymentForm debt={pay} hid={hid} close={() => setPay(null)} notify={notify} qc={qc} />
      )}
      {history && (
        <RepaymentHistory
          debt={history}
          hid={hid}
          role={role}
          close={() => setHistory(null)}
          notify={notify}
          qc={qc}
        />
      )}
      {remove && (
        <ConfirmDialog
          title="Delete debt"
          description="Debts with repayment history must be archived instead."
          onClose={() => setRemove(null)}
          onConfirm={() => void deleteSelected()}
          pending={pending}
        />
      )}
    </>
  );
}
function DebtForm({
  initial,
  close,
  notify,
  qc,
}: {
  initial: Debt | null;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [name, setName] = useState(initial?.name ?? ''),
    [original, setOriginal] = useState(initial?.original ?? ''),
    [balance, setBalance] = useState(initial?.openingBalance ?? ''),
    [monthlyPayment, setMonthlyPayment] = useState(initial?.monthlyPayment ?? '0'),
    [dueDate, setDueDate] = useState(initial?.dueDate ?? todayNairobi()),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      if (initial)
        await patchDebt(initial.id, {
          name,
          monthlyPayment,
          dueDate,
          ...(original !== initial.original ? { original } : {}),
          ...(balance !== initial.openingBalance ? { balance } : {}),
        });
      else
        await createDebt({
          name,
          original,
          ...(balance ? { balance } : {}),
          monthlyPayment,
          dueDate,
        });
      invalidateFinance(qc);
      notify('Debt saved');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={initial ? 'Edit debt' : 'Add loan or debt'} onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Loan / provider" error={fields.name}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.name}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Original amount (KES)" error={fields.original}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.original}
                inputMode="decimal"
                value={original}
                onChange={(e) => setOriginal(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Opening balance (KES)" error={fields.balance}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.balance}
                inputMode="decimal"
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                placeholder="Defaults to original amount"
              />
            )}
          </FormField>
          <FormField label="Monthly payment (KES)" error={fields.monthlyPayment}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.monthlyPayment}
                inputMode="decimal"
                value={monthlyPayment}
                onChange={(e) => setMonthlyPayment(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Due date" error={fields.dueDate}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.dueDate}
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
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
            {pending ? 'Saving…' : 'Save debt'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function RepaymentForm({
  debt,
  hid,
  close,
  notify,
  qc,
}: {
  debt: Debt;
  hid: string;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const cats = useQuery({ queryKey: ['categories', hid], queryFn: () => categories() }),
    [amount, setAmount] = useState(''),
    [date, setDate] = useState(todayNairobi()),
    [categoryId, setCategoryId] = useState(''),
    [method, setMethod] = useState('M-Pesa'),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({}),
    [key] = useState(operationKey);
  const selected =
    categoryId ||
    cats.data?.find((c) => c.type === 'expense' && c.name === 'Debt repayment')?.id ||
    '';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await repay(debt.id, { amount, date, categoryId: selected, method }, key);
      invalidateFinance(qc);
      notify('Repayment recorded');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={`Record repayment: ${debt.name}`} onClose={close}>
      <p className="notice">
        This records an expense in Transactions. FamFin does not send money to the lender.
      </p>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Amount (KES)" error={fields.amount}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.amount}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Date" error={fields.date}>
            {(id, desc) => (
              <input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.date}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            )}
          </FormField>
          <FormField label="Expense category" error={fields.categoryId}>
            {(id, desc) => (
              <select
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.categoryId}
                value={selected}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                <option value="">Choose category</option>
                {cats.data
                  ?.filter((c) => c.type === 'expense')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            )}
          </FormField>
          <FormField label="Method" error={fields.method}>
            {(id, desc) => (
              <select
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.method}
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {methodOptions.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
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
            {pending ? 'Recording…' : 'Record repayment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function RepaymentHistory({
  debt,
  hid,
  role,
  close,
  notify,
  qc,
}: {
  debt: Debt;
  hid: string;
  role: string;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [selected, setSelected] = useState<Repayment | null>(null),
    [reason, setReason] = useState(''),
    [key, setKey] = useState(operationKey),
    [pending, setPending] = useState(false);
  const list = useQuery({
    queryKey: ['debts', hid, debt.id, 'repayments'],
    queryFn: () => repayments(debt.id),
  });
  async function reverse() {
    if (!selected) return;
    setPending(true);
    try {
      await reverseRepayment(debt.id, selected.id, reason, key);
      invalidateFinance(qc);
      notify('Repayment reversed');
      setSelected(null);
      setReason('');
      setKey(operationKey());
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={`${debt.name} repayments`} onClose={close}>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState>No repayments yet.</EmptyState>
      ) : (
        list.data.items.map((entry) => (
          <div className="settingsrow" key={entry.id}>
            <div>
              <strong>{kes(entry.amount)}</strong>
              <div className="sub">
                {entry.date} · {entry.categoryName} · {entry.actor.name}
              </div>
              {entry.reversed && <Pill tone="amber">Reversed</Pill>}
            </div>
            {canManage(role) && !entry.reversed && (
              <button
                className="btn danger small"
                onClick={() => {
                  setSelected(entry);
                  setKey(operationKey());
                }}
              >
                Reverse
              </button>
            )}
          </div>
        ))
      )}
      {selected && (
        <ConfirmDialog
          title="Reverse repayment"
          description={`Reverse ${kes(selected.amount)}? The linked expense will be removed from totals.`}
          reason={reason}
          onReasonChange={setReason}
          onClose={() => setSelected(null)}
          onConfirm={() => void reverse()}
          pending={pending}
        />
      )}
    </Modal>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  bills,
  createBill,
  deleteBill,
  patchBill,
  payBill,
  payments,
  reverseBillPayment,
} from '../api/bills';
import type { Bill, Payment } from '../api/bills';
import { categories } from '../api/categories';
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
export function BillsPage({ hid, role, notify }: Props) {
  const qc = useQueryClient(),
    [status, setStatus] = useState(''),
    [archived, setArchived] = useState(false),
    [edit, setEdit] = useState<Bill | null | false>(false),
    [pay, setPay] = useState<Bill | null>(null),
    [history, setHistory] = useState<Bill | null>(null),
    [remove, setRemove] = useState<Bill | null>(null),
    [reverse, setReverse] = useState<Bill | null>(null),
    [reason, setReason] = useState(''),
    [reverseKey, setReverseKey] = useState(operationKey),
    [pending, setPending] = useState(false);
  const query = { ...(status ? { status } : {}), ...(archived ? { includeArchived: 'true' } : {}) };
  const list = useQuery({ queryKey: ['bills', hid, query], queryFn: () => bills(query) });
  async function archive(b: Bill) {
    try {
      await patchBill(b.id, { archived: !b.archived });
      invalidateFinance(qc);
      notify('Bill updated');
    } catch (e) {
      notify(errorText(e));
    }
  }
  async function deleteSelected() {
    if (!remove) return;
    setPending(true);
    try {
      await deleteBill(remove.id);
      invalidateFinance(qc);
      notify('Bill deleted');
      setRemove(null);
    } catch (e) {
      notify(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function reverseSelected() {
    if (!reverse) return;
    setPending(true);
    try {
      await reverseBillPayment(reverse.id, reason, reverseKey);
      invalidateFinance(qc);
      notify('Payment reversed');
      setReverse(null);
      setReason('');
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
          <h1>Bills & reminders</h1>
          <p className="sub">
            Track scheduled bills. Payment actions record expenses; no money is sent.
          </p>
        </div>
        <div className="toolbarleft">
          <select
            className="select"
            aria-label="Bill status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="upcoming">Upcoming</option>
            <option value="overdue">Overdue</option>
            <option value="paid">Paid</option>
          </select>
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
              Add bill
            </button>
          )}
        </div>
      </div>
      <Card>
        <h2>Scheduled payments</h2>
        {list.isPending ? (
          <Skeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState>No bills match this view.</EmptyState>
        ) : (
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Category</th>
                  <th>Amount</th>
                  <th>Due date</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.name}</strong> {b.archived && <Pill tone="amber">Archived</Pill>}
                    </td>
                    <td>{b.categoryName}</td>
                    <td>{kes(b.amount)}</td>
                    <td>{b.dueDate}</td>
                    <td>
                      <Pill
                        tone={
                          b.status === 'paid' ? 'green' : b.status === 'overdue' ? 'red' : 'amber'
                        }
                      >
                        {b.status}
                      </Pill>
                    </td>
                    <td>
                      <button className="btn secondary small" onClick={() => setHistory(b)}>
                        History
                      </button>{' '}
                      {canManage(role) && (
                        <>
                          <button className="btn secondary small" onClick={() => setEdit(b)}>
                            Edit
                          </button>{' '}
                          <button className="btn secondary small" onClick={() => void archive(b)}>
                            {b.archived ? 'Restore' : 'Archive'}
                          </button>{' '}
                          {!b.archived && b.status !== 'paid' && (
                            <button className="btn green small" onClick={() => setPay(b)}>
                              Mark paid
                            </button>
                          )}{' '}
                          {b.status === 'paid' && (
                            <button
                              className="btn danger small"
                              onClick={() => {
                                setReverse(b);
                                setReverseKey(operationKey());
                              }}
                            >
                              Reverse payment
                            </button>
                          )}{' '}
                          <button className="btn danger small" onClick={() => setRemove(b)}>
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
        <BillForm hid={hid} initial={edit} close={() => setEdit(false)} notify={notify} qc={qc} />
      )}
      {pay && <PayForm bill={pay} close={() => setPay(null)} notify={notify} qc={qc} />}
      {history && <PaymentHistory bill={history} hid={hid} close={() => setHistory(null)} />}
      {remove && (
        <ConfirmDialog
          title="Delete bill"
          description="Bills with payment history must be archived instead."
          onClose={() => setRemove(null)}
          onConfirm={() => void deleteSelected()}
          pending={pending}
        />
      )}
      {reverse && (
        <ConfirmDialog
          title="Reverse bill payment"
          description="The linked expense will be removed from transaction and report totals."
          reason={reason}
          onReasonChange={setReason}
          onClose={() => setReverse(null)}
          onConfirm={() => void reverseSelected()}
          pending={pending}
        />
      )}
    </>
  );
}
function BillForm({
  hid,
  initial,
  close,
  notify,
  qc,
}: {
  hid: string;
  initial: Bill | null;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const cats = useQuery({ queryKey: ['categories', hid], queryFn: () => categories() }),
    [name, setName] = useState(initial?.name ?? ''),
    [categoryId, setCategoryId] = useState(initial?.categoryId ?? ''),
    [amount, setAmount] = useState(initial?.amount ?? ''),
    [dueDate, setDueDate] = useState(initial?.dueDate ?? todayNairobi()),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      if (initial)
        await patchBill(
          initial.id,
          initial.status === 'paid' ? { name } : { name, categoryId, amount, dueDate },
        );
      else await createBill({ name, categoryId, amount, dueDate });
      invalidateFinance(qc);
      notify('Bill saved');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={initial ? 'Edit bill' : 'Add bill'} onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Bill name" error={fields.name}>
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
          <FormField label="Expense category" error={fields.categoryId}>
            {(id, desc) => (
              <select
                id={id}
                aria-describedby={desc}
                aria-invalid={!!fields.categoryId}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
                disabled={initial?.status === 'paid'}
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
                disabled={initial?.status === 'paid'}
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
                disabled={initial?.status === 'paid'}
              />
            )}
          </FormField>
        </div>
        {initial?.status === 'paid' && (
          <p className="notice">
            Reverse the payment before changing its amount, category or due date.
          </p>
        )}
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
            {pending ? 'Saving…' : 'Save bill'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function PayForm({
  bill,
  close,
  notify,
  qc,
}: {
  bill: Bill;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [method, setMethod] = useState('M-Pesa'),
    [paidDate, setPaidDate] = useState(todayNairobi()),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({}),
    [key] = useState(operationKey);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await payBill(bill.id, { method, paidDate }, key);
      invalidateFinance(qc);
      notify('Bill marked paid');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={`Mark ${bill.name} paid`} onClose={close}>
      <p className="notice">
        This records a {kes(bill.amount)} expense in Transactions. FamFin does not send a payment.
      </p>
      <form onSubmit={(e) => void submit(e)}>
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
        <FormField label="Paid date" error={fields.paidDate}>
          {(id, desc) => (
            <input
              id={id}
              aria-describedby={desc}
              aria-invalid={!!fields.paidDate}
              type="date"
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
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
            {pending ? 'Recording…' : 'Record payment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function PaymentHistory({ bill, hid, close }: { bill: Bill; hid: string; close: () => void }) {
  const list = useQuery({
    queryKey: ['bills', hid, bill.id, 'payments'],
    queryFn: () => payments(bill.id),
  });
  return (
    <Modal title={`${bill.name} payment history`} onClose={close}>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState>No payments yet.</EmptyState>
      ) : (
        list.data.items.map((p: Payment) => (
          <div className="settingsrow" key={p.id}>
            <div>
              <strong>{kes(p.amount)}</strong>
              <div className="sub">
                {p.paidDate} · {p.method} · {p.actor.name}
              </div>
            </div>
            {p.reversed && <Pill tone="amber">Reversed</Pill>}
          </div>
        ))
      )}
    </Modal>
  );
}

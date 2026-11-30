import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  contribute,
  contributions,
  createGoal,
  deleteGoal,
  goals,
  patchGoal,
  reverseContribution,
} from '../api/goals';
import type { Goal, Contribution } from '../api/goals';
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
  ProgressBar,
  Skeleton,
  todayNairobi,
} from '../components/ui';
import { canManage, invalidateFinance, operationKey } from './finance-shared';
type Props = { hid: string; role: string; notify: (s: string) => void };
export function GoalsPage({ hid, role, notify }: Props) {
  const qc = useQueryClient(),
    [archived, setArchived] = useState(false),
    [edit, setEdit] = useState<Goal | null | false>(false),
    [saving, setSaving] = useState<Goal | null>(null),
    [history, setHistory] = useState<Goal | null>(null),
    [remove, setRemove] = useState<Goal | null>(null),
    [pending, setPending] = useState(false);
  const list = useQuery({ queryKey: ['goals', hid, archived], queryFn: () => goals(archived) });
  async function deleteSelected() {
    if (!remove) return;
    setPending(true);
    try {
      await deleteGoal(remove.id);
      notify('Goal deleted');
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
          <h1>Savings goals</h1>
          <p className="sub">Track money set aside without adding an expense.</p>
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
              Create goal
            </button>
          )}
        </div>
      </div>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <Card>
          <EmptyState>No savings goals yet.</EmptyState>
        </Card>
      ) : (
        <div className="grid twocol">
          {list.data.items.map((g) => (
            <Card key={g.id}>
              <div className="goalhead">
                <strong>{g.name}</strong>
                <Pill tone={g.archived ? 'amber' : 'green'}>
                  {g.archived ? 'Archived' : `${g.percentSaved}%`}
                </Pill>
              </div>
              <p className="sub">Target date: {g.targetDate ?? 'Not set'}</p>
              <div className="progressrow">
                <div className="progressmeta">
                  <span>
                    {kes(g.saved)} of {kes(g.target)}
                  </span>
                  <span>{kes(g.remaining)} to go</span>
                </div>
                <ProgressBar value={g.percentSaved} label={`${g.name} saved`} />
              </div>
              <div className="toolbarleft">
                <button className="btn secondary small" onClick={() => setHistory(g)}>
                  History
                </button>
                {canManage(role) && (
                  <>
                    <button className="btn secondary small" onClick={() => setEdit(g)}>
                      Edit
                    </button>
                    <button
                      className="btn secondary small"
                      onClick={() =>
                        void patchGoal(g.id, { archived: !g.archived })
                          .then(() => invalidateFinance(qc))
                          .catch((e) => notify(errorText(e)))
                      }
                    >
                      {g.archived ? 'Restore' : 'Archive'}
                    </button>
                    {!g.archived && (
                      <button className="btn green small" onClick={() => setSaving(g)}>
                        Add savings
                      </button>
                    )}
                    <button className="btn danger small" onClick={() => setRemove(g)}>
                      Delete
                    </button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      {edit !== false && (
        <GoalForm initial={edit} close={() => setEdit(false)} notify={notify} qc={qc} />
      )}
      {saving && (
        <ContributionForm goal={saving} close={() => setSaving(null)} notify={notify} qc={qc} />
      )}
      {history && (
        <GoalHistory
          goal={history}
          hid={hid}
          role={role}
          close={() => setHistory(null)}
          notify={notify}
          qc={qc}
        />
      )}
      {remove && (
        <ConfirmDialog
          title="Delete goal"
          description="Goals with contribution history must be archived instead."
          onClose={() => setRemove(null)}
          onConfirm={() => void deleteSelected()}
          pending={pending}
        />
      )}
    </>
  );
}
function GoalForm({
  initial,
  close,
  notify,
  qc,
}: {
  initial: Goal | null;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [name, setName] = useState(initial?.name ?? ''),
    [target, setTarget] = useState(initial?.target ?? ''),
    [alreadySaved, setAlreadySaved] = useState('0'),
    [targetDate, setTargetDate] = useState(initial?.targetDate ?? ''),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError('');
    try {
      if (initial) await patchGoal(initial.id, { name, target, targetDate: targetDate || null });
      else await createGoal({ name, target, alreadySaved, ...(targetDate ? { targetDate } : {}) });
      invalidateFinance(qc);
      notify('Goal saved');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={initial ? 'Edit goal' : 'Create goal'} onClose={close}>
      <form onSubmit={(e) => void submit(e)}>
        <div className="formgrid">
          <FormField label="Goal name" error={fields.name}>
            {(id, describedby) => (
              <input
                id={id}
                aria-describedby={describedby}
                aria-invalid={!!fields.name}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                required
              />
            )}
          </FormField>
          <FormField label="Target (KES)" error={fields.target}>
            {(id, describedby) => (
              <input
                id={id}
                aria-describedby={describedby}
                aria-invalid={!!fields.target}
                inputMode="decimal"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
              />
            )}
          </FormField>
          {!initial && (
            <FormField label="Already saved (KES)" error={fields.alreadySaved}>
              {(id, describedby) => (
                <input
                  id={id}
                  aria-describedby={describedby}
                  aria-invalid={!!fields.alreadySaved}
                  inputMode="decimal"
                  value={alreadySaved}
                  onChange={(e) => setAlreadySaved(e.target.value)}
                />
              )}
            </FormField>
          )}
          <FormField label="Target date (optional)" error={fields.targetDate}>
            {(id, describedby) => (
              <input
                id={id}
                aria-describedby={describedby}
                aria-invalid={!!fields.targetDate}
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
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
            {pending ? 'Saving…' : 'Save goal'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ContributionForm({
  goal,
  close,
  notify,
  qc,
}: {
  goal: Goal;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [amount, setAmount] = useState(''),
    [date, setDate] = useState(todayNairobi()),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({}),
    [key] = useState(operationKey);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await contribute(goal.id, { amount, date }, key);
      invalidateFinance(qc);
      notify('Savings recorded');
      close();
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrorsOf(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={`Add savings to ${goal.name}`} onClose={close}>
      <p className="notice">
        This is an internal allocation. No expense or money transfer is created.
      </p>
      <form onSubmit={(e) => void submit(e)}>
        <FormField label="Amount (KES)" error={fields.amount}>
          {(id, describedby) => (
            <input
              id={id}
              aria-describedby={describedby}
              aria-invalid={!!fields.amount}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          )}
        </FormField>
        <FormField label="Date" error={fields.date}>
          {(id, describedby) => (
            <input
              id={id}
              aria-describedby={describedby}
              aria-invalid={!!fields.date}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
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
            {pending ? 'Saving…' : 'Add savings'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function GoalHistory({
  goal,
  hid,
  role,
  close,
  notify,
  qc,
}: {
  goal: Goal;
  hid: string;
  role: string;
  close: () => void;
  notify: (s: string) => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [selected, setSelected] = useState<Contribution | null>(null),
    [reason, setReason] = useState(''),
    [key, setKey] = useState(operationKey),
    [pending, setPending] = useState(false);
  const list = useQuery({
    queryKey: ['goals', hid, goal.id, 'contributions'],
    queryFn: () => contributions(goal.id),
  });
  async function reverse() {
    if (!selected) return;
    setPending(true);
    try {
      await reverseContribution(goal.id, selected.id, reason, key);
      invalidateFinance(qc);
      notify('Contribution reversed');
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
    <Modal title={`${goal.name} history`} onClose={close}>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState>No contributions yet.</EmptyState>
      ) : (
        list.data.items.map((entry) => (
          <div className="settingsrow" key={entry.id}>
            <div>
              <strong>{kes(entry.amount)}</strong>
              <div className="sub">
                {entry.date} · {entry.actor.name}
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
          title="Reverse contribution"
          description={`Reverse ${kes(selected.amount)}? This restores the goal figure.`}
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

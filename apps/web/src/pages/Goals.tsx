import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
import { Icon } from '../components/DesignIcon';
import { errorText, fieldErrorsOf } from '../api/client';
import {
  PageHeader,
  Card,
  ConfirmDialog,
  DeleteDialog,
  KpiCard,
  OverflowMenu,
  EmptyState,
  ErrorState,
  FormField,
  money,
  Modal,
  Pill,
  ProgressBar,
  Skeleton,
  todayNairobi,
} from '../components/ui';
import { cents, currencyCode, formatDate, formatMonth, fromCents } from '../format';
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
  // The phone quick-add button links here with ?add=1.
  const [params, setParams] = useSearchParams(),
    [choosing, setChoosing] = useState(false);
  useEffect(() => {
    if (!params.has('add') || !canManage(role)) return;
    setChoosing(true);
    setParams({}, { replace: true });
  }, [params, setParams, role]);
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
      <PageHeader
        title="Savings goals"
        description="Track money set aside without adding an expense."
      >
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
      </PageHeader>
      {list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <Card>
          <EmptyState icon="target" title="No savings goals yet.">
            Set a target and record money put aside towards it.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="kpis three">
            <KpiCard
              label="Saved"
              value={money(list.data.totals.saved)}
              icon="coins"
              tone="purple"
            />
            <KpiCard label="Targets" value={money(list.data.totals.target)} icon="target" />
            <KpiCard label="Goals" value={list.data.total} icon="check" tone="green" />
          </div>
          <div className="grid twocol">
            {list.data.items.map((g) => (
              <Card key={g.id}>
                <div className="goalhead">
                  <span className="person">
                    <span className="tile purple" aria-hidden="true">
                      <Icon name="target" />
                    </span>
                    <strong>{g.name}</strong>
                  </span>
                  <span className="actions">
                    <Pill tone={g.archived ? 'amber' : 'purple'}>
                      {g.archived ? 'Archived' : `${g.percentSaved}%`}
                    </Pill>
                    {canManage(role) && (
                      <OverflowMenu
                        label={`More actions for ${g.name}`}
                        items={[
                          {
                            label: g.archived ? 'Restore' : 'Archive',
                            onClick: () =>
                              void patchGoal(g.id, { archived: !g.archived })
                                .then(() => invalidateFinance(qc))
                                .catch((e) => notify(errorText(e))),
                          },
                          { label: 'Delete', danger: true, onClick: () => setRemove(g) },
                        ]}
                      />
                    )}
                  </span>
                </div>
                <div className="progressmeta">
                  <span>
                    {money(g.saved)} of {money(g.target)}
                  </span>
                  <span>{money(g.remaining)} to go</span>
                </div>
                <ProgressBar value={g.percentSaved} tone="purple" thick label={`${g.name} saved`} />
                <GoalOutlook goal={g} hid={hid} />
                <div className="toolbarleft">
                  <button className="btn secondary small" onClick={() => setHistory(g)}>
                    History
                  </button>
                  {canManage(role) && (
                    <>
                      <button className="btn secondary small" onClick={() => setEdit(g)}>
                        Edit
                      </button>
                      {!g.archived && (
                        <button className="btn small" onClick={() => setSaving(g)}>
                          Add savings
                        </button>
                      )}
                    </>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
      {choosing && list.data && (
        <Modal title="Add to which goal?" onClose={() => setChoosing(false)}>
          {list.data.items
            .filter((g) => !g.archived)
            .map((g) => (
              <button
                key={g.id}
                type="button"
                className="menu-item"
                onClick={() => {
                  setChoosing(false);
                  setSaving(g);
                }}
              >
                {g.name}
              </button>
            ))}
          {!list.data.items.some((g) => !g.archived) && <p>Create a goal first.</p>}
        </Modal>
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
        <DeleteDialog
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
/** What it takes to reach the target, and when the last 90 days' pace would get there. */
function GoalOutlook({ goal, hid }: { goal: Goal; hid: string }) {
  const history = useQuery({
    queryKey: ['goals', hid, goal.id, 'contributions'],
    queryFn: () => contributions(goal.id),
  });
  const today = todayNairobi(),
    remaining = cents(goal.remaining);
  if (remaining <= 0n) return <p className="positive">Target reached.</p>;
  const months = goal.targetDate
    ? (Number(goal.targetDate.slice(0, 4)) - Number(today.slice(0, 4))) * 12 +
      (Number(goal.targetDate.slice(5, 7)) - Number(today.slice(5, 7)))
    : null;
  const since = new Date(Date.parse(today) - 90 * 86_400_000).toISOString().slice(0, 10);
  const recent = (history.data?.items ?? [])
    .filter((c) => !c.reversed && c.date >= since)
    .reduce((sum, c) => sum + cents(c.amount), 0n);
  const pace = recent / 3n;
  const monthsAtPace = pace > 0n ? (remaining + pace - 1n) / pace : null;
  let projected: string | null = null;
  if (monthsAtPace !== null && monthsAtPace <= 600n) {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + Number(monthsAtPace));
    projected = d.toISOString().slice(0, 10);
  }
  return (
    <p className="sub">
      {goal.targetDate ? `Target ${formatDate(goal.targetDate)}. ` : 'No target date. '}
      {months !== null &&
        (months > 0
          ? `Save ${money(fromCents((remaining + BigInt(months) - 1n) / BigInt(months)))} a month to get there. `
          : 'The target date is this month or past. ')}
      {projected
        ? `At your recent pace: ${formatMonth(projected)}.`
        : 'Add savings to see a projected completion.'}
    </p>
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
          <FormField label={`Target (${currencyCode()})`} error={fields.target}>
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
            <FormField label={`Already saved (${currencyCode()})`} error={fields.alreadySaved}>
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
        <FormField label={`Amount (${currencyCode()})`} error={fields.amount}>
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
              <strong>{money(entry.amount)}</strong>
              <div className="sub">
                {formatDate(entry.date)} · {entry.actor.name}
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
          description={`Reverse ${money(selected.amount)}? This restores the goal figure.`}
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

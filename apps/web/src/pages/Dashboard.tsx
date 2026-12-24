import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { bills } from '../api/bills';
import { budgets } from '../api/budgets';
import { goals } from '../api/goals';
import { summary } from '../api/reports';
import { transactions } from '../api/transactions';
import {
  Card,
  EmptyState,
  ErrorState,
  KpiCard,
  money,
  ProgressBar,
  Skeleton,
  todayNairobi,
} from '../components/ui';
import { BarChart } from '../components/charts';
import { CategoryTile } from '../components/category';
import { cents, formatDate, percent, relativeDue } from '../format';
import { Icon } from '../components/DesignIcon';
import { TransactionForm } from '../pages';
import { budgetTone } from '../components/budget';

const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', ...options }).format(
    new Date(`${date}T12:00:00+03:00`),
  );

function Heading({
  title,
  subtitle,
  action,
  to,
}: {
  title: string;
  subtitle: string;
  action: string;
  to: string;
}) {
  return (
    <div className="card-heading">
      <div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
      <Link className="text-button" to={to}>
        {action}
        <Icon name="arrow" size={14} />
      </Link>
    </div>
  );
}

export function Dashboard({
  hid,
  role,
  notify,
  fullName,
}: {
  hid: string;
  role: string;
  notify: (message: string) => void;
  fullName: string;
}) {
  const [period, setPeriod] = useState<'month' | 'all'>('month');
  const [adding, setAdding] = useState(false);
  const today = todayNairobi(),
    month = `${today.slice(0, 7)}-01`;
  const report = useQuery({ queryKey: ['summary', hid, period], queryFn: () => summary(period) });
  const recent = useQuery({
    queryKey: ['transactions', hid, 'recent'],
    queryFn: () => transactions({ limit: '4' }),
  });
  const budget = useQuery({ queryKey: ['budgets', hid, month], queryFn: () => budgets(month) });
  const upcoming = useQuery({
    queryKey: ['bills', hid, 'upcoming-dashboard'],
    queryFn: () => bills({ limit: '1' }),
  });
  const savings = useQuery({ queryKey: ['goals', hid, false], queryFn: () => goals() });
  const nextBill = upcoming.data?.items.find((bill) => bill.status !== 'paid');
  const goal = savings.data?.items[0];
  const monthLabel = dateLabel(today, { month: 'long', year: 'numeric' });
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(new Date()),
  );
  return (
    <div className="dashboard-redesign">
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            {dateLabel(today, { weekday: 'long', day: 'numeric', month: 'long' })}
          </span>
          <h1>
            Good {hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'},{' '}
            {fullName.trim().split(/\s+/)[0]}
          </h1>
          <p>Here’s how your household is doing {period === 'month' ? 'this month' : 'overall'}.</p>
        </div>
        <div className="heading-actions">
          <Link className="button secondary" to="/reports">
            Download report
          </Link>
          {role !== 'viewer' && (
            <button className="button" onClick={() => setAdding(true)}>
              <Icon name="plus" size={17} />
              Add transaction
            </button>
          )}
        </div>
      </div>
      {report.isPending ? (
        <Skeleton />
      ) : report.isError ? (
        <ErrorState error={report.error} retry={() => void report.refetch()} />
      ) : (
        <div className="metrics">
          <KpiCard
            label="Net movement"
            value={money(report.data.net)}
            detail="Income less spending"
            icon="chart"
            tone={report.data.net.startsWith('-') ? 'red' : 'green'}
          />
          <KpiCard
            label={period === 'month' ? 'Monthly income' : 'Total income'}
            value={money(report.data.income)}
            detail={period === 'month' ? 'This month' : 'All time'}
            icon="wallet"
          />
          <KpiCard
            label={period === 'month' ? 'Monthly spending' : 'Total spending'}
            value={money(report.data.expenses)}
            detail={`${percent(report.data.expenses, report.data.income)}% of income`}
            icon="swap"
            tone="amber"
          />
          <KpiCard
            label="Savings goals"
            value={money(report.data.position.goalsSaved)}
            detail="Total allocated to goals"
            icon="target"
            tone="purple"
          />
        </div>
      )}
      {upcoming.isPending ? (
        <Skeleton />
      ) : upcoming.isError ? (
        <ErrorState error={upcoming.error} retry={() => void upcoming.refetch()} />
      ) : (
        <div className={`notice ${nextBill?.status === 'overdue' ? 'danger' : ''}`}>
          <div>
            <span className="notice-icon">
              <Icon name="calendar" size={17} />
            </span>
            <p>
              <strong>
                {nextBill
                  ? nextBill.status === 'overdue'
                    ? 'You have an overdue bill'
                    : 'Your next bill is coming up'
                  : 'You’re all caught up on bills'}
              </strong>
              <small>
                {nextBill
                  ? `${nextBill.name} · ${relativeDue(nextBill.dueDate, today)} (${formatDate(nextBill.dueDate)}) · ${money(nextBill.amount)}`
                  : 'No unpaid bills to review.'}
              </small>
            </p>
          </div>
          <Link className="text-button" to="/bills">
            Review bills
            <Icon name="chevron" size={14} />
          </Link>
        </div>
      )}
      <div className="dashboard-grid">
        <Card className="cashflow">
          <Heading
            title="Cash flow"
            subtitle="Income and spending · Last 6 months"
            action="View report"
            to="/reports"
          />
          {report.isPending ? (
            <Skeleton />
          ) : report.isError ? (
            <ErrorState error={report.error} retry={() => void report.refetch()} />
          ) : report.data.monthly.every((m) => !cents(m.income) && !cents(m.expenses)) ? (
            <EmptyState icon="chart">No cash flow recorded in these months.</EmptyState>
          ) : (
            <>
              <BarChart data={report.data.monthly} format={money} />
              {report.data.monthly.filter((m) => cents(m.income) || cents(m.expenses)).length <
                2 && <p className="sub">Trends appear once you have two months of records.</p>}
            </>
          )}
        </Card>
        <Card className="budget-card">
          <Heading title="Monthly budget" subtitle={monthLabel} action="Manage" to="/budgets" />
          {budget.isPending ? (
            <Skeleton />
          ) : budget.isError ? (
            <ErrorState error={budget.error} retry={() => void budget.refetch()} />
          ) : !budget.data.items.length ? (
            <EmptyState>No budgets for this month yet.</EmptyState>
          ) : (
            <>
              <div className="budget-total">
                <div>
                  <span>Spent</span>
                  <strong>{money(budget.data.totals.spent)}</strong>
                </div>
                <div className="align-right">
                  <span>Budget</span>
                  <strong>{money(budget.data.totals.allocated)}</strong>
                </div>
              </div>
              <ProgressBar
                value={percent(budget.data.totals.spent, budget.data.totals.allocated)}
                tone={budgetTone(percent(budget.data.totals.spent, budget.data.totals.allocated))}
                label="Total monthly budget used"
              />
              {budget.data.items.slice(0, 3).map((item) => (
                <div className="budget-row" key={item.id}>
                  <CategoryTile name={item.categoryName} />
                  <div>
                    <b>{item.categoryName}</b>
                    <small>
                      {money(item.spent)} of {money(item.allocated)}
                    </small>
                  </div>
                  <strong className={item.over ? 'negative' : ''}>{item.percentUsed}%</strong>
                </div>
              ))}
            </>
          )}
        </Card>
        <Card className="transactions-card">
          <Heading
            title="Recent transactions"
            subtitle="Latest household activity"
            action="View all"
            to="/transactions"
          />
          {recent.isPending ? (
            <Skeleton />
          ) : recent.isError ? (
            <ErrorState error={recent.error} retry={() => void recent.refetch()} />
          ) : !recent.data.items.length ? (
            <EmptyState>No transactions yet.</EmptyState>
          ) : (
            <div className="transaction-list">
              {recent.data.items.map((item) => (
                <div className="transaction" key={item.id}>
                  <CategoryTile name={item.categoryName} />
                  <div>
                    <b>{item.description}</b>
                    <small>
                      {item.categoryName} · {formatDate(item.date)}
                    </small>
                  </div>
                  <strong className={item.type === 'income' ? 'positive' : ''}>
                    {item.type === 'income' ? '+' : '−'} {money(item.amount)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card className="goals-card">
          <Heading
            title="Savings goals"
            subtitle="Your household’s progress"
            action="View goals"
            to="/goals"
          />
          {savings.isPending ? (
            <Skeleton />
          ) : savings.isError ? (
            <ErrorState error={savings.error} retry={() => void savings.refetch()} />
          ) : !goal ? (
            <EmptyState>No savings goals yet.</EmptyState>
          ) : (
            <>
              <div className="goal-main">
                <div
                  className="goal-ring"
                  style={{
                    background: `conic-gradient(var(--purple) 0 ${Math.min(100, Math.max(0, Number(goal.percentSaved)))}%, var(--bar) 0 100%)`,
                  }}
                  role="img"
                  aria-label={`${goal.percentSaved}% saved`}
                >
                  <span>{goal.percentSaved}%</span>
                </div>
                <div>
                  <span>{goal.name}</span>
                  <strong>{money(goal.saved)}</strong>
                  <small>of {money(goal.target)}</small>
                </div>
              </div>
              <div className="goal-footer">
                <span>
                  {goal.targetDate
                    ? `Target: ${dateLabel(goal.targetDate, { month: 'long', year: 'numeric' })}`
                    : 'No target date'}
                </span>
                <strong>{money(goal.remaining)} to go</strong>
              </div>
            </>
          )}
        </Card>
      </div>
      <div className="dashboard-period">
        <label htmlFor="dashboard-period">Summary period</label>
        <select
          id="dashboard-period"
          className="select"
          value={period}
          onChange={(event) => setPeriod(event.target.value as 'month' | 'all')}
        >
          <option value="month">This month</option>
          <option value="all">All time</option>
        </select>
      </div>
      {role === 'viewer' && <p className="sub">Your role is read-only.</p>}
      {adding && (
        <TransactionForm hid={hid} initial={null} close={() => setAdding(false)} notify={notify} />
      )}
    </div>
  );
}

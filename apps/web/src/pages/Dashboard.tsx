import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { bills } from '../api/bills';
import { budgets } from '../api/budgets';
import { goals } from '../api/goals';
import { summary } from '../api/reports';
import type { Summary } from '../api/reports';
import { transactions } from '../api/transactions';
import {
  Card,
  EmptyState,
  ErrorState,
  kes,
  ProgressBar,
  Skeleton,
  todayNairobi,
} from '../components/ui';
import { Icon } from '../components/DesignIcon';
import { TransactionForm } from '../pages';

const cents = (amount: string) => {
  const [whole = '0', fraction = ''] = amount.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
};
const percent = (amount: string, total: string) => {
  const denominator = cents(total);
  return denominator > 0n ? String((cents(amount) * 100n) / denominator) : '0';
};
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

function CashFlow({ monthly }: { monthly: Summary['monthly'] }) {
  const maximum = monthly.reduce(
    (max, row) => [max, cents(row.income), cents(row.expenses)].reduce((a, b) => (a > b ? a : b)),
    0n,
  );
  const points = (key: 'income' | 'expenses') =>
    monthly
      .map(
        (row, index) =>
          `${monthly.length === 1 ? 380 : (index * 760) / (monthly.length - 1)},${198 - (maximum === 0n ? 0 : Number((cents(row[key]) * 17400n) / maximum) / 100)}`,
      )
      .join(' ');
  return (
    <div className="chart-wrap">
      <div className="chart-legend">
        <span>
          <i className="blue" />
          Income
        </span>
        <span>
          <i className="purple" />
          Spending
        </span>
      </div>
      {maximum === 0n ? (
        <EmptyState>No cash flow recorded in these months.</EmptyState>
      ) : (
        <svg
          className="line-chart"
          viewBox="0 0 760 230"
          preserveAspectRatio="none"
          role="img"
          aria-label="Monthly income and spending over the last six months"
        >
          <title>
            {monthly
              .map(
                (row) => `${row.month}: income ${kes(row.income)}, spending ${kes(row.expenses)}`,
              )
              .join('; ')}
          </title>
          <g className="grid-lines">
            <path d="M0 24H760M0 82H760M0 140H760M0 198H760" />
          </g>
          <polyline className="income-line" points={points('income')} />
          <polyline className="spend-line" points={points('expenses')} />
        </svg>
      )}
      <div className="chart-labels">
        {monthly.map((row) => (
          <span key={row.month}>
            {dateLabel(`${row.month.slice(0, 7)}-01`, { month: 'short' })}
          </span>
        ))}
      </div>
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
          {[
            ['Net movement', report.data.net, 'Income less spending'],
            [
              period === 'month' ? 'Monthly income' : 'Total income',
              report.data.income,
              period === 'month' ? 'This month' : 'All time',
            ],
            [
              period === 'month' ? 'Monthly spending' : 'Total spending',
              report.data.expenses,
              `${percent(report.data.expenses, report.data.income)}% of income`,
            ],
            ['Savings goals', report.data.position.goalsSaved, 'Total allocated to goals'],
          ].map(([label, value, detail]) => (
            <Card className="metric" key={label}>
              <span>{label}</span>
              <strong>{kes(value!)}</strong>
              <small className="neutral">{detail}</small>
            </Card>
          ))}
        </div>
      )}
      {upcoming.isPending ? (
        <Skeleton />
      ) : upcoming.isError ? (
        <ErrorState error={upcoming.error} retry={() => void upcoming.refetch()} />
      ) : (
        <div className="notice">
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
                  ? `${nextBill.name} · ${dateLabel(nextBill.dueDate, { day: 'numeric', month: 'short' })} · ${kes(nextBill.amount)}`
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
          ) : (
            <CashFlow monthly={report.data.monthly} />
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
                  <strong>{kes(budget.data.totals.spent)}</strong>
                </div>
                <div className="align-right">
                  <span>Budget</span>
                  <strong>{kes(budget.data.totals.allocated)}</strong>
                </div>
              </div>
              <ProgressBar
                value={percent(budget.data.totals.spent, budget.data.totals.allocated)}
                label="Total monthly budget used"
              />
              {budget.data.items.slice(0, 3).map((item, index) => (
                <div className="budget-row" key={item.id}>
                  <span className={`category-icon ${['food', 'home', 'transport'][index]}`}>
                    {item.categoryName[0]}
                  </span>
                  <div>
                    <b>{item.categoryName}</b>
                    <small>
                      {kes(item.spent)} of {kes(item.allocated)}
                    </small>
                  </div>
                  <strong>{item.percentUsed}%</strong>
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
                  <span className="merchant-mark">{item.description[0]?.toUpperCase()}</span>
                  <div>
                    <b>{item.description}</b>
                    <small>
                      {item.categoryName} ·{' '}
                      {dateLabel(item.date, { day: 'numeric', month: 'short' })}
                    </small>
                  </div>
                  <strong className={item.type === 'income' ? 'positive' : ''}>
                    {item.type === 'income' ? '+' : '−'} {kes(item.amount)}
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
                    background: `conic-gradient(var(--navy) 0 ${Math.min(100, Math.max(0, Number(goal.percentSaved)))}%, var(--line) 0 100%)`,
                  }}
                  role="img"
                  aria-label={`${goal.percentSaved}% saved`}
                >
                  <span>{goal.percentSaved}%</span>
                </div>
                <div>
                  <span>{goal.name}</span>
                  <strong>{kes(goal.saved)}</strong>
                  <small>of {kes(goal.target)}</small>
                </div>
              </div>
              <div className="goal-footer">
                <span>
                  {goal.targetDate
                    ? `Target: ${dateLabel(goal.targetDate, { month: 'long', year: 'numeric' })}`
                    : 'No target date'}
                </span>
                <strong>{kes(goal.remaining)} to go</strong>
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

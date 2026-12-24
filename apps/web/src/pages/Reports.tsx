import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { csvExport, jsonExport, summary, summaryRange } from '../api/reports';
import { errorText } from '../api/client';
import {
  PageHeader,
  Card,
  EmptyState,
  ErrorState,
  KpiCard,
  money,
  Popover,
  todayNairobi,
  ProgressBar,
  Skeleton,
} from '../components/ui';
import { BarChart, Donut } from '../components/charts';
import { Icon } from '../components/DesignIcon';
import { cents, formatDate, shiftMonth } from '../format';
import { canManage } from './finance-shared';
type Props = {
  hid: string;
  role: string;
  notify: (s: string) => void;
  expired?: boolean;
  restrictedTitle?: string;
};
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
type Range = { from: string; to: string };
const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
function presets(today: string): [string, Range | null][] {
  const month = `${today.slice(0, 7)}-01`;
  return [
    ['This month', { from: month, to: today }],
    ['Last month', { from: shiftMonth(month, -1), to: iso(Date.parse(month) - DAY) }],
    ['Last 3 months', { from: shiftMonth(month, -2), to: today }],
    ['This year', { from: `${today.slice(0, 4)}-01-01`, to: today }],
    ['All time', null],
  ];
}
/** The period of the same length immediately before. */
function previous({ from, to }: Range): Range {
  const length = Date.parse(to) - Date.parse(from);
  const end = Date.parse(from) - DAY;
  return { from: iso(end - length), to: iso(end) };
}
function change(current: string, before: string | undefined) {
  if (before === undefined) return undefined;
  const was = cents(before);
  if (was === 0n) return 'No figure for the previous period';
  const diff = ((cents(current) - was) * 100n) / (was < 0n ? -was : was);
  return `${diff > 0n ? '▲' : diff < 0n ? '▼' : ''} ${diff < 0n ? -diff : diff}% vs previous period`;
}
export function ReportsPage({ hid, role, notify, expired = false, restrictedTitle }: Props) {
  const [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [range, setRange] = useState<{ from: string; to: string } | null>(null),
    [downloading, setDownloading] = useState(false);
  const report = useQuery({
    queryKey: ['summary', hid, 'reports', range],
    queryFn: () => (range ? summaryRange(range.from, range.to) : summary('all')),
    enabled: !expired,
  });
  const before = useQuery({
    queryKey: ['summary', hid, 'reports', 'previous', range],
    queryFn: () => {
      const p = previous(range!);
      return summaryRange(p.from, p.to);
    },
    enabled: !expired && !!range,
  });
  const expenseCategories = [
      ...(report.data?.byCategory.filter((c) => c.type === 'expense') ?? []),
    ].sort((a, b) => (cents(b.total) > cents(a.total) ? 1 : -1)),
    max = expenseCategories.reduce(
      (value, c) => (cents(c.total) > value ? cents(c.total) : value),
      0n,
    );
  async function exportFile(format: 'csv' | 'json') {
    setDownloading(true);
    try {
      const blob =
        format === 'csv'
          ? await csvExport(range ? { from: range.from, to: range.to } : {})
          : await jsonExport();
      saveBlob(blob, `famfin-${format === 'csv' ? 'transactions' : 'household'}.${format}`);
      notify('Download ready');
    } catch (e) {
      notify(errorText(e));
    } finally {
      setDownloading(false);
    }
  }
  return (
    <>
      <PageHeader
        title={expired ? (restrictedTitle ?? 'Trial ended') : 'Financial reports'}
        description="Income and spending come from transactions; savings and obligations are shown separately."
      >
        {(role === 'owner' || (canManage(role) && !expired)) && (
          <Popover
            label="Export"
            className="btn secondary"
            trigger={
              <>
                <Icon name="download" />
                {downloading ? 'Preparing…' : 'Export'}
              </>
            }
          >
            {!expired && canManage(role) && (
              <button disabled={downloading} onClick={() => void exportFile('csv')}>
                Export transactions CSV
              </button>
            )}
            {role === 'owner' && (
              <button disabled={downloading} onClick={() => void exportFile('json')}>
                Download full export (JSON)
              </button>
            )}
          </Popover>
        )}
      </PageHeader>
      {expired ? (
        <Card>
          <p>
            Your household data remains available for Owner export while regular finance access is
            restricted.
          </p>
        </Card>
      ) : (
        <>
          <Card>
            <div className="toolbarleft">
              <div className="segmented" role="group" aria-label="Period">
                {presets(todayNairobi()).map(([label, value]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={value?.from === range?.from && value?.to === range?.to}
                    onClick={() => {
                      setRange(value);
                      setFrom(value?.from ?? '');
                      setTo(value?.to ?? '');
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label>
                From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label>
                To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
              <button
                className="btn secondary small"
                disabled={!from || !to || from > to}
                onClick={() => setRange({ from, to })}
              >
                Apply dates
              </button>
            </div>
            {range && (
              <p className="sub">
                {formatDate(range.from)} to {formatDate(range.to)}
              </p>
            )}
          </Card>
          {report.isPending ? (
            <Skeleton />
          ) : report.isError ? (
            <ErrorState error={report.error} retry={() => void report.refetch()} />
          ) : (
            <>
              <div className="kpis">
                <KpiCard
                  label="Income"
                  value={money(report.data.income)}
                  detail={range ? change(report.data.income, before.data?.income) : undefined}
                  icon="wallet"
                />
                <KpiCard
                  label="Expenses"
                  value={money(report.data.expenses)}
                  detail={range ? change(report.data.expenses, before.data?.expenses) : undefined}
                  icon="swap"
                  tone="amber"
                />
                <KpiCard
                  label="Net (income − expenses)"
                  value={money(report.data.net)}
                  detail={range ? change(report.data.net, before.data?.net) : undefined}
                  icon="chart"
                  tone={report.data.net.startsWith('-') ? 'red' : 'green'}
                />
                <KpiCard
                  label="Outstanding debt"
                  value={money(report.data.position.debtOutstanding)}
                  icon="card"
                  tone="purple"
                />
              </div>
              <Card>
                <h2>Six month trend</h2>
                <BarChart data={report.data.monthly} format={money} />
              </Card>
              <div className="grid dashboard-grid">
                <Card>
                  <h2>Spending by category</h2>
                  {expenseCategories.length === 0 ? (
                    <EmptyState icon="chart">No expenses in this period.</EmptyState>
                  ) : (
                    <>
                      <Donut
                        label="Share of spending by category"
                        items={expenseCategories.map((c) => ({
                          name: c.name,
                          value: Number(cents(c.total)),
                          display: '',
                        }))}
                      />
                      {expenseCategories.map((c) => (
                        <div className="progressrow" key={c.categoryId}>
                          <div className="progressmeta">
                            <span>{c.name}</span>
                            <span>{money(c.total)}</span>
                          </div>
                          <ProgressBar
                            value={max === 0n ? 0 : Number((cents(c.total) * 100n) / max)}
                            label={`${c.name} share of spending`}
                          />
                        </div>
                      ))}
                    </>
                  )}
                </Card>
                <Card>
                  <h2>Financial snapshot</h2>
                  <div className="settingsrow">
                    <span>Cash flow net</span>
                    <strong>{money(report.data.net)}</strong>
                  </div>
                  <div className="settingsrow">
                    <span>Savings goals</span>
                    <strong>
                      {money(report.data.position.goalsSaved)} of{' '}
                      {money(report.data.position.goalsTarget)}
                    </strong>
                  </div>
                  <div className="settingsrow">
                    <span>Debt outstanding</span>
                    <strong>{money(report.data.position.debtOutstanding)}</strong>
                  </div>
                  <div className="settingsrow">
                    <span>Unpaid bills</span>
                    <strong>{money(report.data.position.billsUnpaidTotal)}</strong>
                  </div>
                  <p className="sub">{report.data.position.billsOverdueCount} overdue bills</p>
                </Card>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

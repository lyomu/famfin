import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { csvExport, jsonExport, summary, summaryRange } from '../api/reports';
import { errorText } from '../api/client';
import { Card, EmptyState, ErrorState, kes, ProgressBar, Skeleton } from '../components/ui';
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
const cents = (value: string) => {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
};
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
  const expenseCategories = report.data?.byCategory.filter((c) => c.type === 'expense') ?? [],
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
      <div className="toolbar">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>{expired ? (restrictedTitle ?? 'Trial ended') : 'Financial reports'}</h1>
          <p className="sub">
            Income and spending come from transactions; savings and obligations are shown
            separately.
          </p>
        </div>
        <div className="toolbarleft">
          {canManage(role) && !expired && (
            <button
              className="btn secondary"
              disabled={downloading}
              onClick={() => void exportFile('csv')}
            >
              {downloading ? 'Preparing…' : 'Export transactions CSV'}
            </button>
          )}
          {role === 'owner' && (
            <button
              className="btn secondary"
              disabled={downloading}
              onClick={() => void exportFile('json')}
            >
              {downloading ? 'Preparing…' : 'Download full export (JSON)'}
            </button>
          )}
        </div>
      </div>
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
              <button
                className="btn secondary small"
                onClick={() => {
                  setFrom('');
                  setTo('');
                  setRange(null);
                }}
              >
                All time
              </button>
            </div>
          </Card>
          {report.isPending ? (
            <Skeleton />
          ) : report.isError ? (
            <ErrorState error={report.error} retry={() => void report.refetch()} />
          ) : (
            <>
              <div className="grid stats">
                {[
                  ['Income', report.data.income],
                  ['Expenses', report.data.expenses],
                  ['Net (income − expenses)', report.data.net],
                  ['Outstanding debt', report.data.position.debtOutstanding],
                ].map(([name, value]) => (
                  <Card key={name}>
                    <div className="stathead">{name}</div>
                    <div className="amount">{kes(value ?? '0.00')}</div>
                  </Card>
                ))}
              </div>
              <div className="grid dashgrid">
                <Card>
                  <h2>Spending by category</h2>
                  {expenseCategories.length === 0 ? (
                    <EmptyState>No expenses in this period.</EmptyState>
                  ) : (
                    expenseCategories.map((c) => {
                      const pct = max === 0n ? '0' : String(Number((cents(c.total) * 100n) / max));
                      return (
                        <div className="progressrow" key={c.categoryId}>
                          <div className="progressmeta">
                            <span>{c.name}</span>
                            <span>{kes(c.total)}</span>
                          </div>
                          <ProgressBar value={pct} label={`${c.name} share of spending`} />
                        </div>
                      );
                    })
                  )}
                </Card>
                <Card>
                  <h2>Financial snapshot</h2>
                  <div className="settingsrow">
                    <span>Cash flow net</span>
                    <strong>{kes(report.data.net)}</strong>
                  </div>
                  <div className="settingsrow">
                    <span>Savings goals</span>
                    <strong>
                      {kes(report.data.position.goalsSaved)} of{' '}
                      {kes(report.data.position.goalsTarget)}
                    </strong>
                  </div>
                  <div className="settingsrow">
                    <span>Debt outstanding</span>
                    <strong>{kes(report.data.position.debtOutstanding)}</strong>
                  </div>
                  <div className="settingsrow">
                    <span>Unpaid bills</span>
                    <strong>{kes(report.data.position.billsUnpaidTotal)}</strong>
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

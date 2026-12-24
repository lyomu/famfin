import { useEffect, useRef, useState } from 'react';
import { cents, formatMonth } from '../format';

const scale = (amount: string, max: bigint, size: number) =>
  max === 0n ? 0 : Number((cents(amount) * BigInt(size) * 100n) / max) / 100;

/** Paired income/spending columns. Values are in each column's tooltip and the accessible name. */
export function BarChart({
  data,
  format,
}: {
  data: { month: string; income: string; expenses: string }[];
  format: (amount: string) => string;
}) {
  const max = data
    .flatMap((row) => [cents(row.income), cents(row.expenses)])
    .reduce((a, b) => (b > a ? b : a), 0n);
  // Draw at the container's real width so labels keep their size instead of scaling with it.
  const wrap = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(640);
  useEffect(() => {
    if (!wrap.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(240, Math.round(entry!.contentRect.width))),
    );
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  const plot = 180,
    left = 64,
    group = (width - left) / Math.max(1, data.length);
  const bar = Math.min(20, Math.max(6, group / 2 - 6));
  const compact = (value: bigint) => {
    const units = value / 100n;
    if (units >= 1_000_000n) return `${units / 1_000_000n}M`;
    return units >= 1000n ? `${units / 1000n}k` : `${units}`;
  };
  return (
    <div className="chart-wrap" ref={wrap}>
      <div className="chart-legend">
        <span>
          <i />
          Income
        </span>
        <span>
          <i className="purple" />
          Spending
        </span>
      </div>
      <svg
        className="bar-chart"
        viewBox={`0 0 ${width} ${plot + 34}`}
        role="img"
        aria-label={data
          .map(
            (r) =>
              `${formatMonth(r.month)}: income ${format(r.income)}, spending ${format(r.expenses)}`,
          )
          .join('; ')}
      >
        {[0, 1, 2].map((i) => {
          const y = 8 + (i * plot) / 2;
          return (
            <g key={i}>
              <line x1={left} x2={width} y1={y} y2={y} />
              <text x={left - 8} y={y + 4} textAnchor="end">
                {compact((max * BigInt(2 - i)) / 2n)}
              </text>
            </g>
          );
        })}
        {data.map((row, i) => {
          const x = left + i * group + group / 2;
          return (
            <g key={row.month}>
              {(['income', 'expenses'] as const).map((key, j) => {
                const height = scale(row[key], max, plot);
                return (
                  <rect
                    key={key}
                    className={key === 'income' ? 'income' : 'spend'}
                    x={x + (j === 0 ? -bar - 2 : 2)}
                    y={8 + plot - height}
                    width={bar}
                    height={height}
                    rx={4}
                  >
                    <title>{`${formatMonth(row.month)} ${key === 'income' ? 'income' : 'spending'}: ${format(row[key])}`}</title>
                  </rect>
                );
              })}
              <text x={x} y={plot + 28} textAnchor="middle">
                {formatMonth(row.month, true)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const PALETTE = ['#0b5fff', '#7c3aed', '#0891b2', '#16a34a', '#d97706', '#db2777', '#64748b'];

export function Donut({
  items,
  label,
  centre,
}: {
  items: { name: string; value: number; display: string }[];
  label: string;
  centre?: string;
}) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  // Small slices beyond the palette are grouped so every colour stays distinct.
  const shown =
    items.length > PALETTE.length
      ? [
          ...items.slice(0, PALETTE.length - 1),
          {
            name: 'Other',
            value: items.slice(PALETTE.length - 1).reduce((s, i) => s + i.value, 0),
            display: '',
          },
        ]
      : items;
  let offset = 25;
  return (
    <div className="donut-row">
      <svg className="donut" viewBox="0 0 42 42" role="img" aria-label={label}>
        <circle cx="21" cy="21" r="15.915" fill="none" stroke="var(--bar)" strokeWidth="6" />
        {total > 0 &&
          shown.map((item, i) => {
            const share = (item.value / total) * 100;
            const slice = (
              <circle
                key={item.name}
                cx="21"
                cy="21"
                r="15.915"
                fill="none"
                stroke={PALETTE[i]}
                strokeWidth="6"
                strokeDasharray={`${share} ${100 - share}`}
                strokeDashoffset={offset}
              >
                <title>{`${item.name}: ${Math.round(share)}%`}</title>
              </circle>
            );
            offset -= share;
            return slice;
          })}
        {centre && (
          <text x="21" y="23" textAnchor="middle" fontSize="6">
            {centre}
          </text>
        )}
      </svg>
      <ul className="donut-legend">
        {shown.map((item, i) => (
          <li key={item.name}>
            <i style={{ background: PALETTE[i] }} />
            <span>{item.name}</span>
            <span>{item.display || `${Math.round((item.value / (total || 1)) * 100)}%`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(...values, 1),
    min = Math.min(...values, 0);
  const points = values
    .map(
      (v, i) =>
        `${(i * 100) / Math.max(1, values.length - 1)},${30 - ((v - min) / (max - min || 1)) * 26}`,
    )
    .join(' ');
  return (
    <svg
      className="sparkline"
      viewBox="0 0 100 34"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

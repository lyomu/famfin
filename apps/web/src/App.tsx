import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchReadiness } from './api/health';
import { applyTheme, readTheme } from './theme';
import type { Theme } from './theme';

/**
 * Phase 0 shell. Feature screens (dashboard, transactions, ...) are NOT implemented yet and are
 * deliberately absent: no fake data, no non-functional controls. Phase 2 ports the prototype
 * layout/components onto the real API.
 */
export function App() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const ready = useQuery({ queryKey: ['health', 'ready'], queryFn: fetchReadiness, retry: false });

  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  };

  return (
    <main className="main" style={{ marginLeft: 0, width: '100%', maxWidth: 720 }}>
      <header className="topbar">
        <div>
          <div className="eyebrow">Phase 0 · scaffold</div>
          <h1>FamFin</h1>
        </div>
        <button className="theme-toggle" type="button" onClick={toggle}>
          <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          <span className="theme-label">{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
        </button>
      </header>
      <section className="card" aria-live="polite">
        <h2>Backend status</h2>
        {ready.isPending && <p className="sub">Checking…</p>}
        {ready.isError && (
          <p className="negative" role="alert">
            API unreachable.{' '}
            <button
              className="btn secondary small"
              type="button"
              onClick={() => void ready.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {ready.data && (
          <ul>
            <li>
              PostgreSQL:{' '}
              <span className={`pill ${ready.data.dependencies.postgres.ok ? 'green' : 'red'}`}>
                {ready.data.dependencies.postgres.ok ? 'ok' : 'down'}
              </span>
            </li>
            <li>
              Redis:{' '}
              <span className={`pill ${ready.data.dependencies.redis.ok ? 'green' : 'red'}`}>
                {ready.data.dependencies.redis.ok ? 'ok' : 'down'}
              </span>
            </li>
          </ul>
        )}
      </section>
    </main>
  );
}

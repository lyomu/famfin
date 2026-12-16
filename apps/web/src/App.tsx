import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BrowserRouter,
  Link,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { login, signup, verify, resend, forgot, reset } from './api/auth';
import { errorText, logout, refresh, setSignedOutHandler } from './api/client';
import { billingStatus } from './api/billing';
import { acceptInvite, me, switchHousehold } from './api/households';
import { BudgetsPage, TransactionsPage } from './pages';
import { Dashboard } from './pages/Dashboard';
import { Icon } from './components/DesignIcon';
import type { IconName } from './components/DesignIcon';
import { GoalsPage } from './pages/Goals';
import { DebtsPage } from './pages/Debts';
import { BillsPage } from './pages/Bills';
import { HouseholdPage } from './pages/Household';
import { ReportsPage } from './pages/Reports';
import { SettingsPage } from './pages/Settings';
import { SupportPage } from './pages/Support';
import { UpdateBanner, UpdatesPage, UnsubscribePage } from './pages/Updates';
import { BillingPage } from './pages/Billing';
import { EmptyState, ErrorState, Skeleton, Toast } from './components/ui';
import { applyTheme, readTheme } from './theme';
import type { Theme } from './theme';
import { AdminApp } from './admin/AdminApp';

function Auth({ onReady }: { onReady: () => void }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'verify' | 'forgot' | 'reset'>('login');
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [fullName, setFullName] = useState(''),
    [householdName, setHouseholdName] = useState(''),
    [code, setCode] = useState(''),
    [challenge, setChallenge] = useState(''),
    [error, setError] = useState(''),
    [info, setInfo] = useState(''),
    [busy, setBusy] = useState(false),
    [resendAt, setResendAt] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!resendAt) return;
    const timer = setTimeout(() => tick((value) => value + 1), Math.max(0, resendAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAt]);
  const invite = new URLSearchParams(location.search).get('token') ?? undefined;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'signup') {
        const result = await signup({
          email,
          password,
          fullName,
          ...(invite ? { inviteToken: invite } : { householdName }),
        });
        if (result.verificationRequired === false) {
          const session = await login({ email, password });
          if (session.status === 'authenticated') {
            onReady();
            return;
          }
        }
        setChallenge(result.challengeId);
        setMode('verify');
        setResendAt(Date.now() + 60000);
      } else if (mode === 'login') {
        const result = await login({ email, password });
        if (result.status === 'authenticated') onReady();
        else {
          setChallenge(result.challengeId);
          setMode('verify');
          setResendAt(Date.now() + 60000);
        }
      } else if (mode === 'verify') {
        await verify(challenge, code);
        onReady();
      } else if (mode === 'forgot') {
        const result = await forgot(email);
        setChallenge(result.challengeId);
        setMode('reset');
      } else {
        await reset(challenge, code, password);
        setMode('login');
        setCode('');
        setPassword('');
        setInfo('Password updated. Log in with your new password.');
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="main auth-main auth-redesign">
      <section className="card auth-card">
        <div className="brand">
          <span className="logo">F</span>
          <div>
            <strong>FamFin</strong>
            <small>Family finance</small>
          </div>
        </div>
        <h1 id="auth-heading">
          {mode === 'signup'
            ? 'Create your household'
            : mode === 'verify'
              ? 'Verify your code'
              : mode === 'forgot'
                ? 'Forgot password'
                : mode === 'reset'
                  ? 'Reset password'
                  : 'Welcome back'}
        </h1>
        <p className="auth-description">
          {mode === 'signup'
            ? 'A shared space to plan your household’s finances.'
            : mode === 'verify'
              ? `Enter the verification code sent to ${email}.`
              : mode === 'forgot'
                ? 'Enter your email to request a password reset code.'
                : mode === 'reset'
                  ? 'Enter your email code and choose a new password.'
                  : 'Log in to your household workspace.'}
        </p>
        {invite && (
          <p className="notice">You have an invitation. Sign up or log in to accept it.</p>
        )}
        <form
          onSubmit={(e) => void submit(e)}
          className="auth-form"
          aria-labelledby="auth-heading"
          aria-busy={busy}
        >
          {['signup', 'login', 'forgot'].includes(mode) && (
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          )}
          {mode === 'signup' && (
            <>
              <div className="field">
                <label htmlFor="fullName">Full name</label>
                <input
                  id="fullName"
                  autoComplete="name"
                  placeholder="Your full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              {!invite && (
                <div className="field">
                  <label htmlFor="householdName">Household name</label>
                  <input
                    id="householdName"
                    placeholder="Your household name"
                    value={householdName}
                    onChange={(e) => setHouseholdName(e.target.value)}
                    required
                  />
                </div>
              )}
            </>
          )}
          {['signup', 'login', 'reset'].includes(mode) && (
            <div className="field">
              <label htmlFor="password">{mode === 'reset' ? 'New password' : 'Password'}</label>
              <input
                id="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'login' ? 'Enter your password' : 'At least 10 characters'}
                minLength={mode === 'login' ? 1 : 10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          )}
          {['verify', 'reset'].includes(mode) && (
            <div className="field">
              <label htmlFor="code">6-digit email code</label>
              <input
                id="code"
                autoComplete="one-time-code"
                placeholder="000000"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </div>
          )}
          {info && !error && (
            <p role="status" className="notice">
              {info}
            </p>
          )}
          {error && (
            <p role="alert" className="negative">
              {error}
            </p>
          )}
          <button className="btn" disabled={busy}>
            {busy
              ? 'Please wait…'
              : mode === 'signup'
                ? 'Create account'
                : mode === 'verify'
                  ? 'Verify'
                  : mode === 'forgot'
                    ? 'Request code'
                    : mode === 'reset'
                      ? 'Reset password'
                      : 'Log in'}
          </button>
        </form>
        {mode === 'verify' && (
          <button
            className="btn secondary small"
            disabled={Date.now() < resendAt}
            onClick={() => {
              void resend(challenge)
                .then(() => setResendAt(Date.now() + 60000))
                .catch((e) => setError(errorText(e)));
            }}
          >
            Resend code
          </button>
        )}
        <div className="auth-links">
          {mode === 'login' && <span>New to FamFin?</span>}
          {mode !== 'login' && (
            <button className="text-button" onClick={() => setMode('login')}>
              Log in
            </button>
          )}{' '}
          {mode !== 'signup' && (
            <button className="text-button" onClick={() => setMode('signup')}>
              Sign up
            </button>
          )}{' '}
          {mode === 'login' && (
            <button className="text-button" onClick={() => setMode('forgot')}>
              Forgot password?
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
const nav: readonly [string, string, IconName][] = [
  ['/', 'Overview', 'grid'],
  ['/transactions', 'Transactions', 'swap'],
  ['/budgets', 'Budgets', 'wallet'],
  ['/goals', 'Savings goals', 'target'],
  ['/debts', 'Loans & debts', 'card'],
  ['/bills', 'Bills & reminders', 'calendar'],
  ['/household', 'Household', 'users'],
  ['/reports', 'Reports', 'chart'],
  ['/billing', 'Billing', 'card'],
  ['/settings', 'Settings', 'settings'],
  ['/support', 'Support', 'users'],
  ['/updates', 'Product updates', 'bell'],
];
function Shell({
  user,
  refreshUser,
}: {
  user: Awaited<ReturnType<typeof me>>;
  refreshUser: () => void;
}) {
  const qc = useQueryClient(),
    navigate = useNavigate();
  const currentLocation = useLocation();
  const [search, setSearch] = useState('');
  const activeLabel = nav.find(([path]) => path === currentLocation.pathname)?.[1] ?? 'Workspace';
  const initials = user.fullName
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  const [theme, setTheme] = useState<Theme>(readTheme),
    [toast, setToast] = useState(''),
    [switching, setSwitching] = useState(false);
  const household = user.households.find((h) => h.active);
  const hid = household?.householdId ?? '';
  const billing = useQuery({
    queryKey: ['billing', hid],
    queryFn: billingStatus,
    enabled: !!hid,
    retry: false,
  });
  const actionRole =
    household?.suspended || billing.data?.entitlement?.status === 'past_due'
      ? 'viewer'
      : (household?.role ?? 'viewer');
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    const t = setInterval(
      () => {
        void refresh();
      },
      10 * 60 * 1000,
    );
    return () => clearInterval(t);
  }, []);
  async function change(id: string) {
    const routeAtSwitch = window.location.pathname;
    setSwitching(true);
    try {
      await switchHousehold(id);
      // Drop every cached finance result of the previous household, but keep the observed ['me']
      // query (clear() would detach the mounted component from it and leave the UI on the old role).
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      // A user may navigate while the switch request is in flight. Do not override that route
      // after the response arrives; every page query is keyed by the newly selected household.
      if (window.location.pathname === routeAtSwitch) navigate('/');
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      setToast(errorText(e));
    } finally {
      setSwitching(false);
    }
  }
  async function signout() {
    try {
      await logout();
    } finally {
      qc.clear();
      navigate('/');
    }
  }
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  };
  if (!household)
    return (
      <main className="main auth-main">
        <nav className="toolbarleft" aria-label="Personal navigation">
          <Link to="/settings">Personal settings</Link>
          <Link to="/support">Support</Link>
          <Link to="/updates">Product updates</Link>
        </nav>
        {location.pathname === '/support' ? (
          <>
            <Link to="/settings">Personal settings</Link>
            <SupportPage />
          </>
        ) : location.pathname === '/updates' ? (
          <>
            <Link to="/support">Support</Link>
            <UpdatesPage />
          </>
        ) : location.pathname === '/settings' ? (
          <SettingsPage
            hid=""
            role="viewer"
            user={user}
            householdName=""
            canRename={false}
            signout={() => void signout()}
          />
        ) : (
          <section className="card">
            <h1>Select a household</h1>
            <p className="sub">Accept an invitation to join a household.</p>
            {user.households.map((h) => (
              <button
                key={h.householdId}
                className="btn"
                onClick={() => void change(h.householdId)}
              >
                {h.name}
              </button>
            ))}
            <Routes>
              <Route
                path="/accept-invite"
                element={<AcceptInvite notify={setToast} onDone={refreshUser} />}
              />
            </Routes>
            <Link to={`/accept-invite${location.search}`}>Accept invitation</Link>
            <Link to="/settings">Personal settings</Link>
            <Link to="/support">Support</Link>
            <Link to="/updates">Product updates</Link>
            <button className="btn secondary" onClick={() => void signout()}>
              Log out
            </button>
          </section>
        )}
        <Toast message={toast} />
      </main>
    );
  return (
    <div className="app redesign-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">F</span>
          <div>
            <strong>FamFin</strong>
            <small>Family finance</small>
          </div>
        </div>
        <div className="navlabel">Workspace</div>
        <nav className="nav" aria-label="Main navigation">
          {nav.map(([path, label, icon], i) => (
            <div key={path}>
              {i === 9 && <div className="navlabel">Preferences</div>}
              <NavLink
                to={path}
                end={path === '/'}
                className={({ isActive }) => (isActive ? 'active' : '')}
                aria-label={label}
              >
                <span className="ico" aria-hidden="true">
                  <Icon name={icon} />
                </span>
                <span className="navtext">{label}</span>
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="connection">{household.name}</div>
          <Link to="/settings" className="profile-button">
            <b>{initials}</b>
            <span>
              {user.fullName}
              <small>Household {household.role}</small>
            </span>
            <Icon name="chevron" size={15} />
          </Link>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="crumb">
            <Icon name="home" size={16} />
            <Icon name="chevron" size={13} />
            <strong>{activeLabel}</strong>
          </div>
          <div className="topright">
            <form
              className="design-search"
              onSubmit={(event) => {
                event.preventDefault();
                navigate(`/transactions?q=${encodeURIComponent(search)}`);
              }}
            >
              <Icon name="search" size={17} />
              <input
                aria-label="Search transactions"
                placeholder="Search transactions..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </form>
            <label className="sr-only" htmlFor="household-switch">
              Household
            </label>
            <select
              id="household-switch"
              className="select"
              value={hid}
              onChange={(e) => void change(e.target.value)}
            >
              {user.households.map((h) => (
                <option value={h.householdId} key={h.householdId}>
                  {h.name}
                </option>
              ))}
            </select>
            <button className="theme-toggle" aria-label="Toggle theme" onClick={toggle}>
              {theme === 'dark' ? '☀' : '☾'}
            </button>
            <span className="avatar" aria-label={user.fullName}>
              {user.fullName
                .split(/\s+/)
                .map((x) => x[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </span>
            <button className="btn secondary small" onClick={() => void signout()}>
              Log out
            </button>
          </div>
        </header>
        {billing.data?.entitlement?.status === 'trialing' && (
          <p className="notice">
            Trial active
            {billing.data.entitlement?.trialEndsAt
              ? ` until ${billing.data.entitlement?.trialEndsAt.slice(0, 10)}`
              : ''}
            . <Link to="/billing">View plans</Link>
          </p>
        )}
        {billing.data?.entitlement?.status === 'past_due' && (
          <p className="notice">
            Your household is read-only while payment is overdue.{' '}
            <Link to="/billing">Review billing</Link>
          </p>
        )}
        <UpdateBanner />
        {switching ? (
          <Skeleton />
        ) : household.suspended &&
          !['/settings', '/billing', '/reports', '/support', '/updates'].includes(
            location.pathname,
          ) ? (
          <section className="card">
            <h1>Household access restricted</h1>
            <p>
              Your household is temporarily suspended. Personal settings, billing and authorised
              exports remain available.
            </p>
            {household.role === 'owner' && (
              <Link className="btn secondary" to="/reports">
                Export household data
              </Link>
            )}
          </section>
        ) : ['expired', 'canceled'].includes(billing.data?.entitlement?.status ?? '') &&
          !['/settings', '/billing', '/support', '/updates'].includes(location.pathname) &&
          !(household.suspended && location.pathname === '/reports') ? (
          <section className="card">
            <h1>Subscription ended</h1>
            <p>
              {household.role === 'owner'
                ? 'Open Billing to restore household access.'
                : 'Ask the household owner to renew the subscription.'}
            </p>
            {household.role === 'owner' && (
              <Link className="btn" to="/billing">
                Open Billing
              </Link>
            )}
          </section>
        ) : (
          <Routes>
            <Route path="/support" element={<SupportPage />} />
            <Route path="/updates" element={<UpdatesPage />} />
            <Route
              path="/"
              element={
                <Dashboard hid={hid} role={actionRole} notify={setToast} fullName={user.fullName} />
              }
            />
            <Route
              path="/transactions"
              element={<TransactionsPage hid={hid} role={actionRole} notify={setToast} />}
            />
            <Route
              path="/budgets"
              element={<BudgetsPage hid={hid} role={actionRole} notify={setToast} />}
            />
            <Route
              path="/goals"
              element={<GoalsPage hid={hid} role={actionRole} notify={setToast} />}
            />
            <Route
              path="/debts"
              element={<DebtsPage hid={hid} role={actionRole} notify={setToast} />}
            />
            <Route
              path="/bills"
              element={<BillsPage hid={hid} role={actionRole} notify={setToast} />}
            />
            <Route
              path="/household"
              element={
                <HouseholdPage
                  hid={hid}
                  role={actionRole}
                  notify={setToast}
                  userId={user.id}
                  userEmail={user.email}
                  refreshUser={refreshUser}
                />
              }
            />
            <Route
              path="/reports"
              element={
                <ReportsPage
                  hid={hid}
                  role={household.role}
                  notify={setToast}
                  expired={household.suspended}
                  restrictedTitle="Household export"
                />
              }
            />
            <Route
              path="/billing"
              element={
                billing.data ? <BillingPage hid={hid} status={billing.data} /> : <Skeleton />
              }
            />
            <Route
              path="/accept-invite"
              element={<AcceptInvite notify={setToast} onDone={refreshUser} />}
            />
            <Route
              path="/settings"
              element={
                <SettingsPage
                  hid={hid}
                  role={household.role}
                  user={user}
                  householdName={household.name}
                  canRename={
                    !household.suspended &&
                    ['trialing', 'active'].includes(billing.data?.entitlement?.status ?? '')
                  }
                  signout={() => void signout()}
                />
              }
            />
            <Route
              path="*"
              element={
                <section className="card">
                  <h2>Available in a later release</h2>
                  <EmptyState>This area is being built.</EmptyState>
                </section>
              }
            />
          </Routes>
        )}
      </main>
      <Toast message={toast} />
    </div>
  );
}
function AcceptInvite({ notify, onDone }: { notify: (s: string) => void; onDone: () => void }) {
  const navigate = useNavigate();
  const token = new URLSearchParams(location.search).get('token');
  return (
    <section className="card">
      <h2>Accept invitation</h2>
      {!token ? (
        <p>Open the invitation link from your email.</p>
      ) : (
        <button
          className="btn"
          onClick={() =>
            void acceptInvite(token)
              .then(() => {
                notify('Invitation accepted');
                onDone();
                navigate('/');
              })
              .catch((e) => notify(errorText(e)))
          }
        >
          Accept invitation
        </button>
      )}
    </section>
  );
}
function Root() {
  const [ready, setReady] = useState(false),
    [signedIn, setSignedIn] = useState(false);
  const qc = useQueryClient();
  useEffect(() => {
    setSignedOutHandler(() => {
      setSignedIn(false);
      qc.clear();
    });
    void refresh().then((ok) => {
      setSignedIn(ok);
      setReady(true);
    });
  }, [qc]);
  const user = useQuery({ queryKey: ['me'], queryFn: me, enabled: signedIn, retry: false });
  if (!ready)
    return (
      <main className="main auth-main">
        <Skeleton />
      </main>
    );
  if (!signedIn)
    return (
      <Auth
        onReady={() => {
          setSignedIn(true);
          void qc.invalidateQueries();
        }}
      />
    );
  if (user.isPending)
    return (
      <main className="main auth-main">
        <Skeleton />
      </main>
    );
  if (user.isError)
    return (
      <main className="main auth-main">
        <ErrorState error={user.error} retry={() => void user.refetch()} />
      </main>
    );
  return (
    <Shell
      user={user.data}
      refreshUser={() => {
        void qc.invalidateQueries({ queryKey: ['me'] });
      }}
    />
  );
}
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="/unsubscribe" element={<UnsubscribePage />} />
        <Route path="*" element={<Root />} />
      </Routes>
    </BrowserRouter>
  );
}

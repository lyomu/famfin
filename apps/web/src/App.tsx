import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Link, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { Fragment, useEffect, useState } from 'react';
import { errorText, logout, refresh, setSignedOutHandler } from './api/client';
import { billingStatus } from './api/billing';
import { acceptInvite, me, myAvatar, switchHousehold } from './api/households';
import { bills } from './api/bills';
import { Auth } from './pages/Auth';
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
import {
  Avatar,
  EmptyState,
  ErrorState,
  money,
  Popover,
  Skeleton,
  Toast,
  todayNairobi,
} from './components/ui';
import { LogoutDialog, useDrawer } from './components/shell';
import { CommandPalette } from './components/palette';
import { daysUntil, formatDate, relativeDue, setDisplayCurrency } from './format';
import { applyTheme, readTheme } from './theme';
import type { Theme } from './theme';
import { AdminApp } from './admin/AdminApp';
import { QuickAdd } from './pages/QuickAdd';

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
  ['/support', 'Support', 'lifebuoy'],
  ['/updates', 'Product updates', 'bell'],
];
/** Unpaid bills due within a week, soonest first. */
function BillsBell({ hid }: { hid: string }) {
  const list = useQuery({
    queryKey: ['bills', hid, 'bell'],
    queryFn: () => bills({ limit: '20' }),
    retry: false,
  });
  const today = todayNairobi();
  const due =
    list.data?.items.filter(
      (b) => b.status !== 'paid' && !b.archived && daysUntil(b.dueDate, today) <= 7,
    ) ?? [];
  const overdue = due.some((b) => b.status === 'overdue');
  return (
    <Popover
      label={due.length ? `Bills due: ${due.length}` : 'Bills due: none'}
      wide
      trigger={
        <>
          <Icon name="bell" />
          {due.length > 0 && (
            <span className={`badge-count ${overdue ? 'red' : ''}`} aria-hidden="true">
              {due.length}
            </span>
          )}
        </>
      }
    >
      <div className="popover-label">Bills due this week</div>
      {due.length === 0 && <p className="menu-item">Nothing due in the next 7 days.</p>}
      {due.slice(0, 5).map((b) => (
        <Link key={b.id} to="/bills">
          <span>
            <strong>{b.name}</strong> · {money(b.amount)}
            <br />
            <small className={b.status === 'overdue' ? 'negative' : 'neutral'}>
              {relativeDue(b.dueDate, today)}
            </small>
          </span>
        </Link>
      ))}
      <Link to="/bills">All bills</Link>
    </Popover>
  );
}
const tabs: readonly [string, string, IconName][] = [
  ['/', 'Home', 'home'],
  ['/transactions', 'Activity', 'swap'],
  ['/budgets', 'Budgets', 'wallet'],
  ['/more', 'More', 'menu'],
];
function MorePage({ logout }: { logout: () => void }) {
  return (
    <section className="card">
      <h1>More</h1>
      {nav.slice(3).map(([path, label, icon]) => (
        <Link key={path} to={path} className="menu-item">
          <Icon name={icon} />
          {label}
        </Link>
      ))}
      <button type="button" className="btn danger block" onClick={logout}>
        Log out
      </button>
    </section>
  );
}
function Shell({
  user,
  refreshUser,
}: {
  user: Awaited<ReturnType<typeof me>>;
  refreshUser: () => void;
}) {
  const qc = useQueryClient(),
    navigate = useNavigate();
  const drawer = useDrawer();
  const [palette, setPalette] = useState(false),
    [leaving, setLeaving] = useState(false),
    [quickAdd, setQuickAdd] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const photo = user.avatarUpdatedAt
    ? { key: ['me', user.id, user.avatarUpdatedAt], load: myAvatar }
    : null;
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
  const trialEnds = billing.data?.entitlement?.trialEndsAt;
  const trialDays = trialEnds
    ? Math.max(0, Math.ceil((Date.parse(trialEnds) - Date.now()) / 86_400_000))
    : null;
  return (
    <div className="app redesign-shell">
      {drawer.scrim}
      <aside className={`sidebar ${drawer.open ? 'open' : ''}`}>
        <div className="brand">
          <span className="logo">F</span>
          <div>
            <strong>FamFin</strong>
            <small>Family finance</small>
          </div>
        </div>
        <nav className="nav" aria-label="Main navigation">
          {nav.map(([path, label, icon], i) => (
            <div key={path}>
              {i === 0 && <div className="navlabel">Workspace</div>}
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
          {billing.data?.entitlement?.status === 'trialing' && (
            <Link className="trial-chip" to="/billing">
              <strong>
                {trialDays === null
                  ? 'Free trial'
                  : `Trial: ${trialDays} day${trialDays === 1 ? '' : 's'} left`}
              </strong>
              {trialEnds ? `Ends ${formatDate(trialEnds)} · ` : ''}View plans
            </Link>
          )}
          <Link to="/settings" className="profile-button">
            <Avatar name={user.fullName} photo={photo} />
            <span>
              {user.fullName}
              <small>{household.role}</small>
            </span>
            <Icon name="chevron" size={15} />
          </Link>
          <button type="button" className="side-button logout" onClick={() => setLeaving(true)}>
            <Icon name="logout" />
            Log out
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          {drawer.button}
          <label className="household-picker" htmlFor="household-switch">
            <span>Household</span>
            <select id="household-switch" value={hid} onChange={(e) => void change(e.target.value)}>
              {user.households.map((h) => (
                <option value={h.householdId} key={h.householdId}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          <div className="topright">
            <button type="button" className="design-search" onClick={() => setPalette(true)}>
              <Icon name="search" size={17} />
              Search
              <kbd>Ctrl K</kbd>
            </button>
            <button
              type="button"
              className="icon-button phone-only"
              aria-label="Search"
              onClick={() => setPalette(true)}
            >
              <Icon name="search" />
            </button>
            <BillsBell hid={hid} />
            <button
              type="button"
              className="icon-button"
              aria-label="Toggle theme"
              onClick={toggle}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </div>
        </header>
        {billing.data?.entitlement?.status === 'past_due' && (
          <p className="notice warn">
            Your household is read-only while payment is overdue.{' '}
            <Link to="/billing">Review billing</Link>
          </p>
        )}
        <UpdateBanner />
        {switching ? (
          <Skeleton />
        ) : household.suspended &&
          !['/settings', '/billing', '/reports', '/support', '/updates', '/more'].includes(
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
          !['/settings', '/billing', '/support', '/updates', '/more'].includes(location.pathname) &&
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
            <Route path="/more" element={<MorePage logout={() => setLeaving(true)} />} />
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
      <nav className="tabbar" aria-label="Quick navigation">
        {tabs.map(([path, label, icon], i) => (
          <Fragment key={path}>
            {i === 2 &&
              (actionRole === 'viewer' ? (
                <span />
              ) : (
                <button
                  type="button"
                  className="fab"
                  aria-label="Quick add"
                  onClick={() => setQuickAdd(true)}
                >
                  <Icon name="plus" size={26} />
                </button>
              ))}
            <NavLink to={path} end={path === '/'}>
              <Icon name={icon} />
              {label}
            </NavLink>
          </Fragment>
        ))}
      </nav>
      {quickAdd && (
        <QuickAdd hid={hid} role={actionRole} notify={setToast} close={() => setQuickAdd(false)} />
      )}
      {palette && <CommandPalette pages={nav} close={() => setPalette(false)} />}
      {leaving && (
        <LogoutDialog onClose={() => setLeaving(false)} onConfirm={() => void signout()} />
      )}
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
  // Set during render so every amount below uses the same label.
  setDisplayCurrency(user.data?.currency);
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

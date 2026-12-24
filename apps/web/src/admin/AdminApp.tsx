import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import type { AdminProfile, AdminResource } from '@famfin/contracts';
import { Avatar, ErrorState, Modal, Skeleton, Toast } from '../components/ui';
import { Icon } from '../components/DesignIcon';
import type { IconName } from '../components/DesignIcon';
import { LogoutDialog, useDrawer } from '../components/shell';
import { errorText } from '../api/client';
import { applyTheme, readTheme } from '../theme';
import { adminRequest, onAdminSignedOut, refreshAdmin, setAdminToken } from './client';
import { SupportPage } from '../pages/Support';
import { AnnouncementsPage } from './Announcements';
import { Brand, Login } from './Login';
import { Overview } from './Overview';
import { Directory } from './Directory';
import { UserPage } from './UserPage';
import { HealthPage } from './Health';
import { PlatformSettingsPage } from './PlatformSettings';

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
type Item = { path: string; label: string; icon: IconName };
const groups: [string, Item[]][] = [
  [
    'Platform',
    [
      { path: '', label: 'Overview', icon: 'grid' },
      { path: 'users', label: 'Users', icon: 'users' },
      { path: 'households', label: 'Households', icon: 'home' },
    ],
  ],
  [
    'Billing',
    [
      { path: 'subscriptions', label: 'Subscriptions', icon: 'wallet' },
      { path: 'invoices', label: 'Invoices', icon: 'card' },
      { path: 'payments', label: 'Payment issues', icon: 'swap' },
    ],
  ],
  [
    'Messages',
    [
      { path: 'support', label: 'Support', icon: 'lifebuoy' },
      { path: 'announcements', label: 'Announcements', icon: 'bell' },
      { path: 'emails', label: 'Email delivery', icon: 'history' },
    ],
  ],
  [
    'Operations',
    [
      { path: 'privacy', label: 'Privacy requests', icon: 'shield' },
      { path: 'holds', label: 'Preservation holds', icon: 'archive' },
      { path: 'audit', label: 'Audit history', icon: 'chart' },
      { path: 'health', label: 'Service health', icon: 'alert' },
      { path: 'settings', label: 'Settings', icon: 'settings' },
    ],
  ],
];
const nav = groups.flatMap(([, items]) => items);
const resources: AdminResource[] = [
  'users',
  'households',
  'subscriptions',
  'invoices',
  'payments',
  'emails',
  'privacy',
  'holds',
  'audit',
];
const href = (path: string) => `/admin${path ? `/${path}` : ''}`;
const environment = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'Local'
  : 'Production';

function Shell({ profile, signout }: { profile: AdminProfile; signout: () => Promise<void> }) {
  const [theme, setTheme] = useState(readTheme),
    [toast, setToast] = useState(''),
    [leaving, setLeaving] = useState(false),
    [quick, setQuick] = useState(false),
    drawer = useDrawer(),
    navigate = useNavigate();
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const tab = (path: string, name: string, icon: IconName) => (
    <NavLink to={href(path)} end>
      <Icon name={icon} />
      {name}
    </NavLink>
  );
  return (
    <div className="app redesign-shell admin-shell">
      {drawer.scrim}
      <aside className={`sidebar ${drawer.open ? 'open' : ''}`}>
        <Brand />
        <nav className="nav" aria-label="Platform navigation">
          {groups.map(([group, items]) => (
            <Fragment key={group}>
              <div className="navlabel">{group}</div>
              {items.map((item) => (
                <NavLink
                  key={item.path}
                  to={href(item.path)}
                  end={item.path !== 'users'}
                  className={({ isActive }) => (isActive ? 'active' : '')}
                  aria-label={item.label}
                >
                  <span className="ico">
                    <Icon name={item.icon} />
                  </span>
                  <span className="navtext">{item.label}</span>
                </NavLink>
              ))}
            </Fragment>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="profile-button">
            <Avatar name={profile.fullName} />
            <span>
              {profile.fullName}
              <small>Platform owner</small>
            </span>
          </div>
          <button type="button" className="side-button logout" onClick={() => setLeaving(true)}>
            <Icon name="logout" />
            Log out
          </button>
        </div>
      </aside>
      <main className="main">
        <div className="env-strip">
          {environment} environment · Payments are in test mode. No live money moves.
        </div>
        <header className="topbar">
          {drawer.button}
          <div className="topright">
            <button
              type="button"
              className="icon-button"
              aria-label="Toggle theme"
              onClick={() => {
                const next = theme === 'light' ? 'dark' : 'light';
                applyTheme(next);
                setTheme(next);
              }}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </div>
        </header>
        <Routes>
          <Route index element={<Overview />} />
          {resources.map((resource) => (
            <Route
              key={resource}
              path={resource}
              element={
                <Directory
                  key={resource}
                  resource={resource}
                  userId={profile.id}
                  notify={setToast}
                />
              }
            />
          ))}
          <Route path="users/:id" element={<UserPage userId={profile.id} notify={setToast} />} />
          <Route path="health" element={<HealthPage />} />
          <Route path="support" element={<SupportPage founder />} />
          <Route path="announcements" element={<AnnouncementsPage />} />
          <Route path="settings" element={<PlatformSettingsPage notify={setToast} />} />
          <Route
            path="more"
            element={
              <section className="card">
                <h1>More</h1>
                {nav.slice(2).map((item) => (
                  <NavLink key={item.path} to={href(item.path)} className="menu-item">
                    <Icon name={item.icon} />
                    {item.label}
                  </NavLink>
                ))}
                <button type="button" className="btn danger block" onClick={() => setLeaving(true)}>
                  Log out
                </button>
              </section>
            }
          />
          <Route path="login" element={<Navigate to="/admin" replace />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
      <nav className="tabbar" aria-label="Quick navigation">
        {tab('', 'Home', 'home')}
        {tab('users', 'Users', 'users')}
        <button
          type="button"
          className="fab"
          aria-label="Quick actions"
          onClick={() => setQuick(true)}
        >
          <Icon name="plus" size={26} />
        </button>
        {tab('support', 'Support', 'lifebuoy')}
        {tab('more', 'More', 'menu')}
      </nav>
      {quick && (
        <Modal title="Quick actions" onClose={() => setQuick(false)}>
          {(
            [
              ['announcements', 'New announcement', 'bell'],
              ['holds', 'Preservation holds', 'archive'],
              ['payments', 'Payment issues', 'swap'],
              ['settings', 'Settings', 'settings'],
            ] as const
          ).map(([path, name, icon]) => (
            <button
              key={path}
              type="button"
              className="menu-item"
              onClick={() => {
                setQuick(false);
                navigate(href(path));
              }}
            >
              <Icon name={icon} />
              {name}
            </button>
          ))}
        </Modal>
      )}
      {leaving && (
        <LogoutDialog
          onClose={() => setLeaving(false)}
          onConfirm={() => void signout().catch((e) => setToast(errorText(e)))}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}

function Root() {
  const qc = useQueryClient(),
    navigate = useNavigate(),
    navigation = useRef(navigate),
    [ready, setReady] = useState(false),
    [signedIn, setSignedIn] = useState(false);
  navigation.current = navigate;
  useEffect(() => {
    onAdminSignedOut(() => {
      setSignedIn(false);
      qc.clear();
      navigation.current('/admin/login', { replace: true });
    });
    let mounted = true;
    void refreshAdmin().then((ok) => {
      if (mounted) {
        setSignedIn(ok);
        setReady(true);
      }
    });
    return () => {
      mounted = false;
      onAdminSignedOut(() => {});
    };
  }, [qc]);
  const profile = useQuery({
    queryKey: ['admin', 'me'],
    queryFn: () => adminRequest<AdminProfile>('/auth/me'),
    enabled: signedIn,
  });
  if (!ready)
    return (
      <main className="main auth-main">
        <Skeleton />
      </main>
    );
  if (!signedIn)
    return (
      <Login
        ready={() => {
          setSignedIn(true);
          navigate('/admin', { replace: true });
        }}
      />
    );
  if (profile.isPending)
    return (
      <main className="main auth-main">
        <Skeleton />
      </main>
    );
  if (profile.isError)
    return (
      <main className="main auth-main">
        <ErrorState error={profile.error} retry={() => void profile.refetch()} />
        <button
          className="btn secondary"
          onClick={() => {
            setSignedIn(false);
            qc.clear();
            setAdminToken(null);
          }}
        >
          Back to sign-in
        </button>
      </main>
    );
  return (
    <Shell
      profile={profile.data}
      signout={async () => {
        await adminRequest('/auth/logout', {});
        setAdminToken(null);
        setSignedIn(false);
        qc.clear();
        navigate('/admin/login', { replace: true });
      }}
    />
  );
}
export function AdminApp() {
  return (
    <QueryClientProvider client={client}>
      <Root />
    </QueryClientProvider>
  );
}

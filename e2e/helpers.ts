/* eslint-disable @typescript-eslint/no-explicit-any -- arbitrary JSON from the API and Mailpit */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import pg from 'pg';

export const API = `${process.env.API_BASE_URL ?? 'http://localhost:3000'}/api/v1`;
export const MAILPIT = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? '8025'}`;
export const PASSWORD = 'correct horse battery staple';
export const ORIGIN = process.env.APP_BASE_URL ?? 'http://localhost:5173';
const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin';

export const uniqueEmail = (tag = 'e2e') => `${tag}.${randomUUID().slice(0, 8)}@example.test`;
export const today = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
  return p; // YYYY-MM-DD in Nairobi
};
/** Today as the app shows it, e.g. "16 Dec 2026". */
export const todayShown = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
    .format(new Date())
    .replace('Sept', 'Sep');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Newest email to `to`, optionally only once there are more than `after` messages (for resends). */
const seenMail = new Map<string, Set<string>>();
async function mailTo(to: string, after = 0, subject?: string): Promise<any> {
  const end = Date.now() + 25_000;
  while (Date.now() < end) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await r.json()) as { messages: { ID: string }[] };
    if (messages.length > after) {
      for (const message of messages) {
        if (after > 0 && seenMail.get(to)?.has(message.ID)) continue;
        const full = await (await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)).json();
        if (!subject || full.Subject === subject) return full;
      }
    }
    await sleep(250);
  }
  throw new Error(`no email for ${to} (is the worker running with EMAIL_PROVIDER=smtp-local?)`);
}
export async function mailCount(to: string): Promise<number> {
  const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
  const { messages } = (await r.json()) as { messages: { ID: string }[] };
  seenMail.set(to, new Set(messages.map((m) => m.ID)));
  return messages.length;
}
export async function latestCode(email: string, after = 0): Promise<string> {
  const m = await mailTo(email, after, 'Your FamFin verification code');
  const code = /\b(\d{6})\b/.exec(m.Text)?.[1];
  if (!code) throw new Error('no 6-digit code in email');
  return code;
}
/** Waits for a particular non-secret email without printing the mailbox or message. */
export async function deliveredMail(
  email: string,
  subject: string,
): Promise<{ Subject: string; Text: string }> {
  return mailTo(email, 0, subject);
}
export async function inviteLink(email: string): Promise<string> {
  // The mailbox may already hold an OTP email; wait for the actual invitation.
  const end = Date.now() + 25_000;
  while (Date.now() < end) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await r.json()) as { messages: { ID: string }[] };
    for (const m of messages) {
      const full: any = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const url = /(http:\/\/[^\s]+\/accept-invite\?token=[^\s]+)/.exec(full.Text)?.[1];
      if (url) return url;
    }
    await sleep(300);
  }
  throw new Error('no invitation link in email');
}

/* ---------- UI flows (through the real screens) ---------- */

export async function signUpViaUi(
  page: Page,
  opts: { email?: string; name?: string; household?: string } = {},
) {
  const email = opts.email ?? uniqueEmail();
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Full name').fill(opts.name ?? 'Jane Nalianya');
  await page.getByLabel('Household name').fill(opts.household ?? 'Nalianya household');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('6-digit email code').fill(await latestCode(email));
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ }),
  ).toBeVisible();
  return email;
}

/** Log in through the UI; handles the new-device code step when it appears. */
export async function loginViaUi(page: Page, email: string, password = PASSWORD) {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const before = await mailCount(email);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  const code = page.getByLabel('6-digit email code');
  const dash = page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ });
  await expect(code.or(dash)).toBeVisible();
  if (await code.isVisible()) {
    await code.fill(await latestCode(email, before));
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
  }
}

export async function addTransactionViaUi(
  page: Page,
  t: {
    type?: 'Expense' | 'Income';
    amount: string;
    description: string;
    category: string;
    method?: string;
    date?: string;
  },
) {
  await page.getByRole('link', { name: 'Transactions' }).click();
  // The Overview has its own "Add transaction"; wait until it has been replaced.
  await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add transaction' });
  if (t.type) await dialog.getByLabel('Type').selectOption({ label: t.type });
  await dialog.getByLabel('Amount (KES)').fill(t.amount);
  await dialog.getByLabel('Description').fill(t.description);
  await dialog.getByLabel('Category').selectOption({ label: t.category });
  if (t.method) await dialog.getByLabel('Method').selectOption({ label: t.method });
  if (t.date) await dialog.getByLabel('Date').fill(t.date);
  await dialog.getByRole('button', { name: 'Save transaction' }).click();
  await expect(dialog).toBeHidden();
}

/* ---------- API fixtures (fast setup; the UI is what is under test) ---------- */

export class ApiUser {
  token = '';
  readonly cookies = new Map<string, string>();
  constructor(
    readonly email: string,
    readonly name = 'API User',
  ) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = {
      'content-type': 'application/json',
      origin: ORIGIN,
      'x-requested-with': 'famfin',
      ...headers,
    };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.cookies.size)
      h.cookie = [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
    const res = await fetch(`${API}${path}`, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair!.indexOf('=');
      this.cookies.set(pair!.slice(0, i), decodeURIComponent(pair!.slice(i + 1)));
    }
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as any) : null };
  }

  static async signUp(
    opts: { email?: string; household?: string; name?: string; inviteToken?: string } = {},
  ) {
    const u = new ApiUser(opts.email ?? uniqueEmail('api'), opts.name);
    const s = await u.call('POST', '/auth/signup', {
      email: u.email,
      password: PASSWORD,
      fullName: u.name,
      ...(opts.inviteToken
        ? { inviteToken: opts.inviteToken }
        : { householdName: opts.household ?? 'API household' }),
    });
    expect(s.status).toBe(202);
    const v = await u.call('POST', '/auth/otp/verify', {
      challengeId: s.body.challengeId,
      code: await latestCode(u.email),
    });
    expect(v.status).toBe(200);
    u.token = v.body.accessToken;
    return u;
  }

  async categoryId(name: string): Promise<string> {
    const r = await this.call('GET', '/categories?includeArchived=true');
    const c = r.body.items.find((x: any) => x.name === name);
    if (!c) throw new Error(`category ${name} missing`);
    return c.id;
  }

  async addTx(categoryName: string, over: Record<string, unknown> = {}) {
    const categoryId = await this.categoryId(categoryName);
    const type = (over.type as string) ?? 'expense';
    const r = await this.call(
      'POST',
      '/transactions',
      {
        type,
        amount: '10.00',
        description: 'API entry',
        categoryId,
        method: 'Cash',
        date: today(),
        ...over,
      },
      { 'idempotency-key': `k${randomUUID().replace(/-/g, '').slice(0, 24)}` },
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  }

  /** Invites `email` with `role`, reads the real invitation email, returns the accept token. */
  async invite(email: string, role: 'administrator' | 'contributor' | 'viewer'): Promise<string> {
    const r = await this.call('POST', '/household/invite', { email, role });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return new URL(await inviteLink(email)).searchParams.get('token')!;
  }

  /** Brand-new member of this user's household with `role` (signs up via the invite, then accepts). */
  async addMember(role: 'administrator' | 'contributor' | 'viewer', name = 'Member') {
    const email = uniqueEmail(role);
    const token = await this.invite(email, role);
    const m = await ApiUser.signUp({ email, inviteToken: token, name });
    const a = await m.call('POST', '/household/invitations/accept', { token });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    return m;
  }
}

/* ---------- direct DB fixtures for states the product cannot reach yet (billing is Phase 5) ---------- */
export async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
export async function setSubscription(email: string, status: 'expired' | 'trialing' | 'canceled') {
  await withDb((c) =>
    c.query(
      `UPDATE subscriptions SET status = $2::"SubscriptionStatus", trial_ends_at = CASE WHEN $2 = 'trialing' THEN now() + interval '30 days' ELSE trial_ends_at END
       WHERE household_id IN (SELECT household_id FROM household_members m JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.role = 'owner')`,
      [email, status],
    ),
  );
}

export async function newDevice(
  browser: Browser,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    locale: 'en-KE',
    timezoneId: 'Africa/Nairobi',
  });
  return { context, page: await context.newPage() };
}

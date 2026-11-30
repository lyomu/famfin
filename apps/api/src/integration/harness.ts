/* eslint-disable @typescript-eslint/no-explicit-any -- test harness parses arbitrary JSON bodies */
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { loadEnv } from '@famfin/config';
import type { Env } from '@famfin/config';
import { createPrisma } from '@famfin/db';
import type { PrismaClient } from '@famfin/db';
import { unseal } from '@famfin/mail';
import { createApp } from '../app.factory.js';
import type { Clock } from '../common/clock.js';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct horse battery staple';

export class FakeClock implements Clock {
  private t = Date.now();
  now(): Date {
    return new Date(this.t);
  }
  /** Jump to an absolute instant (boundary tests). */
  set(iso: string): void {
    this.t = new Date(iso).getTime();
  }
  advance(ms: number): void {
    this.t += ms;
  }
  advanceMinutes(m: number): void {
    this.advance(m * 60_000);
  }
  advanceDays(d: number): void {
    this.advance(d * 86_400_000);
  }
}

/** Minimal browser: keeps cookies per instance so device/refresh cookies behave like a real client. */
export class Browser {
  readonly cookies = new Map<string, string>();
  accessToken: string | null = null;
  constructor(private readonly base: string) {}

  async call(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      token?: string | null;
      headers?: Record<string, string>;
      csrf?: boolean;
    } = {},
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const token = opts.token === undefined ? this.accessToken : opts.token;
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.csrf) {
      headers.origin = ORIGIN;
      headers['x-requested-with'] = 'famfin';
    }
    if (this.cookies.size) {
      headers.cookie = [...this.cookies]
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ');
    }
    const res = await fetch(`${this.base}/api/v1${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(';');
      const i = pair!.indexOf('=');
      const name = pair!.slice(0, i);
      const value = decodeURIComponent(pair!.slice(i + 1));
      if (!value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: res.status, body, headers: res.headers };
  }
}

export interface Ctx {
  app: INestApplication;
  base: string;
  env: Env;
  clock: FakeClock;
  db: PrismaClient;
  browser(): Browser;
  readOtp(challengeId: string): Promise<string>;
  readInviteToken(invitationId: string): Promise<string>;
  outboxCount(where: object): Promise<number>;
  close(): Promise<void>;
}

export async function startApp(extra: Record<string, string> = {}): Promise<Ctx> {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
    REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
    OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
    CORS_ORIGINS: ORIGIN,
    REDIS_KEY_PREFIX: `famfin:test:${randomUUID()}:`,
    RATE_LIMIT_AUTH_PER_MINUTE: '1000',
    OTP_RESEND_COOLDOWN_SECONDS: '0',
    OTP_MAX_SENDS_PER_HOUR: '1000',
    ...extra,
  });
  const clock = new FakeClock();
  const app = await createApp(env, { clock });
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const db = createPrisma(env.DATABASE_URL);

  const unsealFor = async (where: object): Promise<Record<string, string>> => {
    const ev = await db.outboxEvent.findFirst({ where, orderBy: { createdAt: 'desc' } });
    if (!ev?.secretPayload) throw new Error('no sealed outbox event found');
    return unseal<Record<string, string>>(env.OTP_HMAC_SECRET, ev.secretPayload, ev.id);
  };
  return {
    app,
    base,
    env,
    clock,
    db,
    browser: () => new Browser(base),
    readOtp: async (id) => (await unsealFor({ payload: { path: ['otpId'], equals: id } })).code!,
    readInviteToken: async (id) =>
      (await unsealFor({ payload: { path: ['invitationId'], equals: id } })).token!,
    outboxCount: (where) => db.outboxEvent.count({ where }),
    close: async () => {
      await app.close();
      await db.$disconnect();
    },
  };
}

export const uniqueEmail = (tag = 'u') => `${tag}.${randomUUID().slice(0, 8)}@example.test`;

/** Signs up and verifies; returns a logged-in browser and the ids needed by tests. */
export async function registerUser(
  ctx: Ctx,
  opts: { email?: string; householdName?: string; fullName?: string; inviteToken?: string } = {},
) {
  const email = opts.email ?? uniqueEmail();
  const b = ctx.browser();
  const signup = await b.call('POST', '/auth/signup', {
    body: {
      email,
      password: PASSWORD,
      fullName: opts.fullName ?? 'Test User',
      ...(opts.inviteToken
        ? { inviteToken: opts.inviteToken }
        : { householdName: opts.householdName ?? 'Test household' }),
    },
  });
  if (signup.status !== 202)
    throw new Error(`signup failed: ${signup.status} ${JSON.stringify(signup.body)}`);
  const code = await ctx.readOtp(signup.body.challengeId);
  const verify = await b.call('POST', '/auth/otp/verify', {
    body: { challengeId: signup.body.challengeId, code },
  });
  if (verify.status !== 200)
    throw new Error(`verify failed: ${verify.status} ${JSON.stringify(verify.body)}`);
  b.accessToken = verify.body.accessToken;
  const user = await ctx.db.user.findUniqueOrThrow({ where: { email } });
  return { b, email, userId: user.id, householdId: verify.body.activeHouseholdId as string | null };
}

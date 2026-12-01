import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Env } from './env.js';

export const BILLING_PLANS = [
  { code: 'monthly', amount: '299.00', currency: 'KES', periodDays: 30 },
  { code: 'annual', amount: '2999.00', currency: 'KES', periodDays: 365 },
] as const;
export type PlanCode = (typeof BILLING_PLANS)[number]['code'];
export function planFor(code: string) {
  return BILLING_PLANS.find((plan) => plan.code === code);
}

export interface BillingEvidence {
  state: 'succeeded' | 'failed' | 'pending' | 'reconciling';
  checkoutId: string;
  merchantId: string | null;
  amount: string | null;
  currency: string | null;
  receipt: string | null;
  resultCode: string | null;
}
export interface BillingProvider {
  readonly name: 'fake' | 'mpesa';
  initiateStk(input: {
    attemptId: string;
    phone: string;
    amount: string;
    currency: 'KES';
    now: Date;
  }): Promise<{ checkoutId: string; merchantId: string }>;
  queryStk(checkoutId: string, now: Date): Promise<BillingEvidence>;
}

const fakeKey = (env: Env, checkout: string) => `${env.REDIS_KEY_PREFIX}billing:fake:${checkout}`;
export class FakeBillingProvider implements BillingProvider {
  readonly name = 'fake';
  constructor(
    private readonly env: Env,
    private readonly redis: Redis,
  ) {
    if (
      env.NODE_ENV === 'production' ||
      !env.ENABLE_FAKE_PROVIDERS ||
      env.BILLING_PROVIDER !== 'fake'
    )
      throw new Error('Fake billing is not enabled locally.');
  }
  async initiateStk(input: {
    attemptId: string;
    phone: string;
    amount: string;
    currency: 'KES';
    now: Date;
  }) {
    const checkoutId = `fake-${randomUUID()}`;
    const merchantId = `fake-merchant-${randomUUID()}`;
    const suffix = input.phone.slice(-3);
    // Local-only fault injection: model an initiation whose outcome cannot be confirmed.
    if (suffix === '006') throw new Error('fake_initiation_unconfirmed');
    await this.redis.set(
      fakeKey(this.env, checkoutId),
      JSON.stringify({
        merchantId,
        amount: input.amount,
        currency: input.currency,
        suffix,
        createdAt: input.now.toISOString(),
        receipt: `FAKE${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
      }),
      'EX',
      7 * 86400,
    );
    return { checkoutId, merchantId };
  }
  async queryStk(checkoutId: string, now: Date): Promise<BillingEvidence> {
    const raw = await this.redis.get(fakeKey(this.env, checkoutId));
    if (!raw)
      return {
        state: 'reconciling',
        checkoutId,
        merchantId: null,
        amount: null,
        currency: null,
        receipt: null,
        resultCode: null,
      };
    const value = JSON.parse(raw) as {
      merchantId: string;
      amount: string;
      currency: string;
      suffix: string;
      createdAt: string;
      receipt: string;
    };
    const elapsed = now.getTime() - new Date(value.createdAt).getTime();
    const state =
      value.suffix === '003'
        ? 'pending'
        : value.suffix === '004' && elapsed < 90_000
          ? 'pending'
          : ['001', '002'].includes(value.suffix)
            ? 'failed'
            : 'succeeded';
    return {
      state,
      checkoutId,
      merchantId: value.merchantId,
      amount: value.suffix === '005' ? '1.00' : value.amount,
      currency: value.currency,
      receipt: state === 'succeeded' ? value.receipt : null,
      resultCode: state === 'failed' ? value.suffix : state === 'succeeded' ? '0' : null,
    };
  }
}

function timestamp(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}${get('month')}${get('day')}${get('hour')}${get('minute')}${get('second')}`;
}
export class DarajaSandboxProvider implements BillingProvider {
  readonly name = 'mpesa';
  private token: { value: string; expiresAt: number } | null = null;
  private readonly base = 'https://sandbox.safaricom.co.ke';
  constructor(private readonly env: Env) {
    if (env.BILLING_PROVIDER !== 'daraja-sandbox' || env.MPESA_ENV !== 'sandbox')
      throw new Error('Only Daraja sandbox is supported.');
  }
  private async accessToken(now: Date): Promise<string> {
    if (this.token && this.token.expiresAt > now.getTime() + 60_000) return this.token.value;
    const credentials = Buffer.from(
      `${this.env.MPESA_CONSUMER_KEY}:${this.env.MPESA_CONSUMER_SECRET}`,
    ).toString('base64');
    const response = await fetch(`${this.base}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${credentials}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('daraja_oauth_failed');
    const body = (await response.json()) as { access_token?: string; expires_in?: string };
    if (!body.access_token) throw new Error('daraja_oauth_invalid');
    this.token = {
      value: body.access_token,
      expiresAt: now.getTime() + Math.min(Number(body.expires_in ?? 3600), 3600) * 1000,
    };
    return this.token.value;
  }
  private async post(path: string, body: unknown, now: Date): Promise<Record<string, unknown>> {
    const token = await this.accessToken(now);
    const response = await fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('daraja_request_failed');
    return (await response.json()) as Record<string, unknown>;
  }
  async initiateStk(input: {
    attemptId: string;
    phone: string;
    amount: string;
    currency: 'KES';
    now: Date;
  }) {
    const time = timestamp(input.now);
    const shortcode = this.env.MPESA_SHORTCODE!;
    const password = Buffer.from(`${shortcode}${this.env.MPESA_PASSKEY}${time}`).toString('base64');
    const result = await this.post(
      '/mpesa/stkpush/v1/processrequest',
      {
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: time,
        TransactionType: 'CustomerPayBillOnline',
        Amount: input.amount.slice(0, -3),
        PartyA: input.phone,
        PartyB: shortcode,
        PhoneNumber: input.phone,
        CallBackURL: this.env.MPESA_CALLBACK_URL,
        AccountReference: `FAMFIN-${input.attemptId.slice(0, 8)}`,
        TransactionDesc: 'FamFin subscription',
      },
      input.now,
    );
    if (
      String(result.ResponseCode) !== '0' ||
      !result.CheckoutRequestID ||
      !result.MerchantRequestID
    )
      throw new Error('daraja_initiation_rejected');
    return {
      checkoutId: String(result.CheckoutRequestID),
      merchantId: String(result.MerchantRequestID),
    };
  }
  async queryStk(checkoutId: string, now: Date): Promise<BillingEvidence> {
    const time = timestamp(now);
    const result = await this.post(
      '/mpesa/stkpushquery/v1/query',
      {
        BusinessShortCode: this.env.MPESA_SHORTCODE,
        Password: Buffer.from(
          `${this.env.MPESA_SHORTCODE}${this.env.MPESA_PASSKEY}${time}`,
        ).toString('base64'),
        Timestamp: time,
        CheckoutRequestID: checkoutId,
      },
      now,
    );
    const code = result.ResultCode == null ? null : String(result.ResultCode);
    // Public Daraja query documentation does not establish independent amount/currency/receipt
    // evidence. A success therefore remains in reconciliation and never activates access.
    return {
      state: code === null ? 'pending' : code === '0' ? 'reconciling' : 'failed',
      checkoutId: String(result.CheckoutRequestID ?? checkoutId),
      merchantId: result.MerchantRequestID ? String(result.MerchantRequestID) : null,
      amount: null,
      currency: null,
      receipt: null,
      resultCode: code,
    };
  }
}

export function createBillingProvider(env: Env, redis: Redis): BillingProvider | null {
  if (env.BILLING_PROVIDER === 'fake') return new FakeBillingProvider(env, redis);
  if (env.BILLING_PROVIDER === 'daraja-sandbox') return new DarajaSandboxProvider(env);
  return null;
}

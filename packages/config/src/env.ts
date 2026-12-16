import { z } from 'zod';

/**
 * Environment contract shared by the API and the worker.
 * Phase 0 validates only what Phase 0 uses. Later-phase variables (JWT, OTP, email, M-Pesa)
 * are documented in .env.example and are added to this schema in the phase that needs them.
 */
const secret = z.string().min(32, 'must be at least 32 characters');
const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgres URL'),
    REDIS_URL: z
      .string()
      .min(1)
      .refine((v) => /^rediss?:\/\//.test(v), 'must be a redis URL'),
    APP_BASE_URL: z.string().url(),
    API_BASE_URL: z.string().url(),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    TZ: z.literal('Africa/Nairobi').default('Africa/Nairobi'),
    TRIAL_LENGTH_DAYS: z.coerce.number().int().min(1).default(30),
    SWAGGER_ENABLED: bool,
    /** Local fake providers (mail/payments). Must never be enabled in production. */
    ENABLE_FAKE_PROVIDERS: bool,
    /** D10 purge scheduler; off until migration, holds and restore procedures are reviewed. */
    RETENTION_JOBS_ENABLED: bool,
    /** Server-held secrets (Phase 1). Each must be >= 32 chars and distinct. */
    JWT_ACCESS_SECRET: secret,
    REFRESH_TOKEN_PEPPER: secret,
    OTP_HMAC_SECRET: secret,
    /** 'none' sends nothing (events stay queued). 'smtp-local' (Mailpit) requires ENABLE_FAKE_PROVIDERS. */
    EMAIL_PROVIDER: z.enum(['none', 'smtp-local', 'resend']).default('none'),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM_ADDRESS: z.string().email().default('notifications@famfin.app'),
    SMTP_HOST: z.string().default('127.0.0.1'),
    REDIS_KEY_PREFIX: z.string().default('famfin:'),
    /** 'false' lets the founder sign in to /admin with a password only. Temporary, until email delivery exists. */
    ADMIN_OTP_REQUIRED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /** 'false' lets users sign up and log in with a password only (no emailed code). Temporary, until email delivery exists. */
    EMAIL_OTP_REQUIRED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().min(1).default(10),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(60),
    OTP_MAX_SENDS_PER_HOUR: z.coerce.number().int().min(1).default(5),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    BILLING_PROVIDER: z.enum(['none', 'fake', 'daraja-sandbox']).default('none'),
    MPESA_ENV: z.enum(['sandbox', 'live']).default('sandbox'),
    MPESA_CONSUMER_KEY: z.string().optional(),
    MPESA_CONSUMER_SECRET: z.string().optional(),
    MPESA_SHORTCODE: z.string().optional(),
    MPESA_PASSKEY: z.string().optional(),
    MPESA_CALLBACK_URL: z.string().url().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.MPESA_ENV === 'live')
      ctx.addIssue({
        code: 'custom',
        path: ['MPESA_ENV'],
        message: 'live M-Pesa is disabled in Phase 5',
      });
    if (
      env.BILLING_PROVIDER === 'fake' &&
      (!env.ENABLE_FAKE_PROVIDERS || env.NODE_ENV === 'production')
    )
      ctx.addIssue({
        code: 'custom',
        path: ['BILLING_PROVIDER'],
        message: 'fake billing requires explicit local fake-provider opt-in',
      });
    if (
      env.BILLING_PROVIDER === 'daraja-sandbox' &&
      (!env.MPESA_CONSUMER_KEY ||
        !env.MPESA_CONSUMER_SECRET ||
        !env.MPESA_SHORTCODE ||
        !env.MPESA_PASSKEY ||
        !env.MPESA_CALLBACK_URL)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['BILLING_PROVIDER'],
        message: 'Daraja sandbox credentials and callback URL are required',
      });
    if (env.NODE_ENV === 'production' && env.ENABLE_FAKE_PROVIDERS) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENABLE_FAKE_PROVIDERS'],
        message: 'fake providers cannot be enabled when NODE_ENV=production',
      });
    }
    if (env.EMAIL_PROVIDER === 'smtp-local' && !env.ENABLE_FAKE_PROVIDERS) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'smtp-local is a local fake provider and requires ENABLE_FAKE_PROVIDERS=true',
      });
    }
    if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'RESEND_API_KEY is required when EMAIL_PROVIDER=resend',
      });
    }
    const secrets = [env.JWT_ACCESS_SECRET, env.REFRESH_TOKEN_PEPPER, env.OTP_HMAC_SECRET];
    if (new Set(secrets).size !== secrets.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_ACCESS_SECRET'],
        message: 'secrets must be distinct from each other',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      secrets.some((v) => /^(dev|change-?me|example|test)/i.test(v))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_ACCESS_SECRET'],
        message: 'placeholder secrets are not allowed in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.CORS_ORIGINS.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS must list exact origins in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.CORS_ORIGINS.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'wildcard origin is not allowed',
      });
    }
  });

export type Env = z.infer<typeof schema>;

/** Parses and validates env. Throws an Error listing variable names only, never values. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `- ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}

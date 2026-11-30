import { z } from 'zod';

/**
 * Environment contract shared by the API and the worker.
 * Phase 0 validates only what Phase 0 uses. Later-phase variables (JWT, OTP, email, M-Pesa)
 * are documented in .env.example and are added to this schema in the phase that needs them.
 */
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
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.ENABLE_FAKE_PROVIDERS) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENABLE_FAKE_PROVIDERS'],
        message: 'fake providers cannot be enabled when NODE_ENV=production',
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

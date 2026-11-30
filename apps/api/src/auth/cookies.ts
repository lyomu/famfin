import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '@famfin/config';

export const REFRESH_COOKIE = 'famfin_rt';
export const DEVICE_COOKIE = 'famfin_did';
const AUTH_PATH = '/api/v1/auth';
const DAY_MS = 86_400_000;

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !(k in out)) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        /* ignore malformed cookie */
      }
    }
  }
  return out;
}

function base(env: Env): CookieOptions {
  // Secure everywhere except local development over http.
  return { httpOnly: true, secure: env.NODE_ENV === 'production', path: AUTH_PATH };
}

/** Refresh token: HttpOnly, SameSite=Strict, scoped to the auth routes. Never in a JSON body. */
export function setRefreshCookie(res: Response, env: Env, token: string, expires: Date): void {
  res.cookie(REFRESH_COOKIE, token, { ...base(env), sameSite: 'strict', expires });
}
export function clearRefreshCookie(res: Response, env: Env): void {
  res.clearCookie(REFRESH_COOKIE, { ...base(env), sameSite: 'strict' });
}
/** Long-lived random device identifier used only for new-device step-up detection. */
export function setDeviceCookie(res: Response, env: Env, value: string): void {
  res.cookie(DEVICE_COOKIE, value, {
    ...base(env),
    sameSite: 'lax',
    maxAge: 400 * DAY_MS,
  });
}

export function cookiesOf(req: Request): Record<string, string> {
  return parseCookies(req.headers.cookie);
}

/**
 * CSRF defence for cookie-authenticated endpoints (refresh/logout): SameSite=Strict plus a
 * mandatory exact Origin match against CORS_ORIGINS and a custom header browsers will not add
 * cross-site without a CORS preflight.
 */
export function isTrustedOrigin(req: Request, env: Env): boolean {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !env.CORS_ORIGINS.includes(origin)) return false;
  return req.headers['x-requested-with'] === 'famfin';
}

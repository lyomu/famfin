import { ApiError } from '../api/client';
let token: string | null = null;
let pending: Promise<boolean> | null = null;
let signedOut = () => {};
export const onAdminSignedOut = (callback: () => void) => {
  signedOut = callback;
};
export const setAdminToken = (value: string | null) => {
  token = value;
};
const headers = () => ({
  'Content-Type': 'application/json',
  'X-Requested-With': 'famfin',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

export function refreshAdmin(): Promise<boolean> {
  if (!pending) {
    const refresh = async () => {
      try {
        const r = await fetch('/api/v1/admin/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: headers(),
        });
        if (!r.ok) {
          token = null;
          return false;
        }
        token = ((await r.json()) as { accessToken: string }).accessToken;
        return true;
      } catch {
        token = null;
        return false;
      }
    };
    const locked = async () =>
      'locks' in navigator
        ? await navigator.locks.request('famfin-admin-refresh', async () => await refresh())
        : await refresh();
    pending = locked().finally(() => {
      pending = null;
    });
  }
  return pending;
}

export async function adminRequest<T>(path: string, body?: unknown, retry = true): Promise<T> {
  const r = await fetch(`/api/v1/admin${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const authPath = [
    '/auth/login',
    '/auth/verify',
    '/auth/resend',
    '/auth/refresh',
    '/auth/logout',
  ].includes(path);
  if (r.status === 401 && !authPath && retry && (await refreshAdmin()))
    return adminRequest(path, body, false);
  if (!r.ok) {
    const detail = await r
      .json()
      .catch(() => ({ code: 'request_failed', message: 'Request failed. Try again.' }));
    if (r.status === 401 && !authPath) {
      token = null;
      signedOut();
    }
    throw new ApiError(r.status, detail);
  }
  return r.status === 204 ? (undefined as T) : (r.json() as Promise<T>);
}

export type ApiFailure = {
  code: string;
  message: string;
  requestId?: string;
  fieldErrors?: { field: string; message: string }[];
};
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: ApiFailure,
  ) {
    super(detail.message);
  }
}
let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;
let onSignedOut: (() => void) | null = null;
export const setSignedOutHandler = (handler: () => void) => {
  onSignedOut = handler;
};
export const setAccessToken = (token: string | null) => {
  accessToken = token;
};
async function refreshUnlocked(): Promise<boolean> {
  const response = await fetch('/api/v1/auth/refresh', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'famfin' },
  });
  if (!response.ok) {
    accessToken = null;
    return false;
  }
  const data = (await response.json()) as { accessToken: string };
  accessToken = data.accessToken;
  return true;
}
/**
 * Cross-tab mutual exclusion for refresh. The refresh cookie is shared by every tab and the server
 * treats a replayed rotated token as theft (revoking the session), so two tabs must never refresh at
 * the same moment. This relies on the Web Locks API (Chrome/Edge 69+, Firefox 96+, Safari 15.4+).
 * A shared-nothing fallback (BroadcastChannel claims) was tried and is NOT reliable: a tab that loads
 * later misses the other tab's claim. Without Web Locks only same-tab single-flight applies, and a
 * simultaneous refresh from two tabs signs the user out (safe, but annoying). See docs/09 report.
 */
async function withTabLock<T>(task: () => Promise<T>): Promise<T> {
  if ('locks' in navigator && navigator.locks) {
    return navigator.locks.request('famfin-refresh', task);
  }
  return task();
}
export function refresh(): Promise<boolean> {
  if (!refreshPromise)
    refreshPromise = withTabLock(refreshUnlocked).finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}
export async function request<T>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const response = await fetch(`/api/v1${path}`, { ...options, credentials: 'include', headers });
  // Auth endpoints (login, verify, ...) answer 401 for bad credentials: that is not an expired
  // session, so it must neither trigger a refresh nor sign the user out.
  const isAuthRoute = path.startsWith('/auth/');
  if (response.status === 401 && retry && !isAuthRoute && (await refresh()))
    return request<T>(path, options, false);
  if (!response.ok) {
    let detail: ApiFailure = { code: 'request_failed', message: 'Request failed.' };
    try {
      detail = (await response.json()) as ApiFailure;
    } catch {
      /* non-JSON error body: keep the generic failure */
    }
    if (response.status === 401 && !isAuthRoute) {
      accessToken = null;
      onSignedOut?.();
    }
    throw new ApiError(response.status, detail);
  }
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}
export async function download(path: string, retry = true): Promise<Blob> {
  const headers = new Headers();
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const response = await fetch(`/api/v1${path}`, { credentials: 'include', headers });
  if (response.status === 401 && retry && (await refresh())) return download(path, false);
  if (!response.ok) {
    let detail: ApiFailure = { code: 'request_failed', message: 'Download failed.' };
    try {
      detail = (await response.json()) as ApiFailure;
    } catch {
      /* non-JSON error body; keep generic detail */
    }
    throw new ApiError(response.status, detail);
  }
  return response.blob();
}
/** Server field errors keyed by field name, for inline form messages. */
export const fieldErrorsOf = (error: unknown): Record<string, string> =>
  error instanceof ApiError
    ? Object.fromEntries((error.detail.fieldErrors ?? []).map((f) => [f.field, f.message]))
    : {};
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Request failed.';
/** Support details, offered behind "Copy error details" rather than shown in the message. */
export const errorDetails = (error: unknown) =>
  error instanceof ApiError && error.detail.requestId
    ? `${error.detail.code} (request ${error.detail.requestId})`
    : '';
export async function logout() {
  await fetch('/api/v1/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'famfin' },
  });
  accessToken = null;
  onSignedOut?.();
}

import type { ReadyResponse } from '@famfin/contracts';

/** Returns the readiness body for both 200 and 503; throws only on network failure. */
export async function fetchReadiness(): Promise<ReadyResponse> {
  const res = await fetch('/api/v1/health/ready');
  const body = (await res.json()) as ReadyResponse | { message?: unknown };
  if ('dependencies' in body) return body;
  // Nest wraps 503 payloads: { message: ReadyResponse, ... }
  const nested = (body as { message?: ReadyResponse }).message;
  if (nested && typeof nested === 'object' && 'dependencies' in nested) return nested;
  throw new Error('Unexpected readiness response');
}

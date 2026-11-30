import { Redis } from 'ioredis';
import pg from 'pg';

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

async function timed(fn: () => Promise<void>, timeoutMs: number): Promise<ProbeResult> {
  const start = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch (e) {
    // Only the error class/code is surfaced; messages can contain connection strings.
    const code = (e as { code?: string }).code ?? (e as Error).name ?? 'error';
    return { ok: false, latencyMs: Math.round(performance.now() - start), error: String(code) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function probePostgres(databaseUrl: string, timeoutMs = 2000): Promise<ProbeResult> {
  return timed(async () => {
    const client = new pg.Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: timeoutMs,
    });
    client.on('error', () => undefined);
    await client.connect();
    try {
      await client.query('SELECT 1');
    } finally {
      await client.end().catch(() => undefined);
    }
  }, timeoutMs + 500);
}

export function probeRedis(redisUrl: string, timeoutMs = 2000): Promise<ProbeResult> {
  return timed(async () => {
    const client = new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: timeoutMs,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    client.on('error', () => undefined);
    try {
      await client.connect();
      const pong = await client.ping();
      if (pong !== 'PONG') throw new Error('unexpected ping reply');
    } finally {
      client.disconnect();
    }
  }, timeoutMs + 500);
}

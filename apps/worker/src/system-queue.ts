export const SYSTEM_QUEUE = 'system';

export interface SystemPingJob {
  kind: 'ping';
}

/** Phase 0 smoke handler: proves the queue → worker path end to end. Carries no business data. */
export function handleSystemJob(job: { name: string; data: unknown }): { pong: true } {
  if (job.name !== 'ping') {
    throw new Error(`Unknown system job: ${job.name}`);
  }
  return { pong: true };
}

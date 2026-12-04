import type { PrismaClient } from '@famfin/db';

type Id = { id: string };
const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

/** Bounded, idempotent D10 cleanup. Never removes live financial or billing ledger rows. */
export async function sweepRetention(prisma: PrismaClient, now: Date) {
  const providerBefore = daysAgo(now, 180);
  const outboxBefore = daysAgo(now, 90);
  const failedBefore = daysAgo(now, 180);
  return prisma.$transaction(async (tx) => {
    // Shared with operator hold placement: a successful hold can never race a cleanup batch.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(47203420)`;
    const audit = await tx.$queryRaw<Id[]>`
      SELECT a.id FROM audit_events a
      WHERE a.occurred_at < ${now}::timestamptz - INTERVAL '2 years'
        AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.released_at IS NULL
          AND (h.expires_at IS NULL OR h.expires_at > ${now})
          AND ((h.subject_type = 'audit_event' AND h.subject_id = a.id)
            OR (h.subject_type = 'household' AND h.subject_id = a.household_id)))
      ORDER BY a.occurred_at, a.id LIMIT 500 FOR UPDATE OF a SKIP LOCKED`;
    if (audit.length)
      await tx.auditEvent.deleteMany({ where: { id: { in: audit.map((r) => r.id) } } });

    // Unknown/unresolved callbacks are deliberately retained for investigation.
    const provider = await tx.$queryRaw<Id[]>`
      SELECT e.id FROM provider_events e
      WHERE e.processed_at < ${providerBefore}
        AND e.outcome IN ('applied','duplicate','rejected')
        AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.released_at IS NULL
          AND (h.expires_at IS NULL OR h.expires_at > ${now})
          AND h.subject_type = 'provider_event' AND h.subject_id = e.id)
        AND NOT EXISTS (SELECT 1 FROM payment_attempts a JOIN retention_holds h
          ON h.subject_type = 'household' AND h.subject_id = a.household_id
          WHERE a.checkout_request_id = e.checkout_request_id AND a.provider = e.provider
            AND h.released_at IS NULL AND (h.expires_at IS NULL OR h.expires_at > ${now}))
      ORDER BY e.processed_at, e.id LIMIT 500 FOR UPDATE OF e SKIP LOCKED`;
    if (provider.length)
      await tx.providerEvent.deleteMany({ where: { id: { in: provider.map((r) => r.id) } } });

    const outbox = await tx.$queryRaw<Id[]>`
      SELECT e.id FROM outbox_events e
      WHERE ((e.status IN ('sent','expired') AND e.created_at < ${outboxBefore})
          OR (e.status = 'failed' AND e.created_at < ${failedBefore}))
        AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.released_at IS NULL
          AND (h.expires_at IS NULL OR h.expires_at > ${now})
          AND ((h.subject_type = 'outbox_event' AND h.subject_id = e.id)
            OR (h.subject_type = 'household' AND h.subject_id = e.household_id)))
      ORDER BY e.created_at, e.id LIMIT 500 FOR UPDATE OF e SKIP LOCKED`;
    const outboxIds = outbox.map((r) => r.id);
    if (outboxIds.length) {
      await tx.notificationLog.deleteMany({ where: { outboxEventId: { in: outboxIds } } });
      await tx.outboxEvent.deleteMany({ where: { id: { in: outboxIds } } });
    }
    return {
      audits: audit.length,
      providerEvents: provider.length,
      outboxEvents: outboxIds.length,
    };
  });
}

import type { PrismaClient } from '@famfin/db';
import type { WorkerClock } from './notifications.js';

/** Reactivates accounts whose timed suspension has ended. Indefinite suspensions have no end. */
export async function sweepSuspensions(prisma: PrismaClient, clock: WorkerClock): Promise<number> {
  const now = clock.now();
  const due = await prisma.user.findMany({
    where: { status: 'disabled', suspendedUntil: { lte: now } },
    select: { id: true },
    take: 100,
  });
  let count = 0;
  for (const { id } of due) {
    count += await prisma.$transaction(async (tx) => {
      // Conditional: an operator may have changed the suspension since it was read.
      const changed = await tx.user.updateMany({
        where: { id, status: 'disabled', suspendedUntil: { lte: now } },
        data: { status: 'active', suspendedUntil: null, suspensionReason: null },
      });
      if (changed.count)
        await tx.auditEvent.create({
          data: {
            action: 'system.users.reactivate',
            outcome: 'success',
            targetType: 'users',
            targetId: id,
            occurredAt: now,
          },
        });
      return changed.count;
    });
  }
  return count;
}

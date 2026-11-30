import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@famfin/db';
import { PrismaService } from './prisma.service.js';

export type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditInput {
  action: string;
  outcome: 'success' | 'failure' | 'denied';
  actorUserId?: string | null;
  householdId?: string | null;
  targetType?: string;
  targetId?: string;
  requestId?: string;
  /** Must already be redacted: never passwords, OTPs or tokens. */
  metadata?: Record<string, string | number | boolean | null>;
}

@Injectable()
export class AuditService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Pass a transaction client so the audit row commits atomically with the change. */
  async record(input: AuditInput, db: Db = this.prisma.db): Promise<void> {
    await db.auditEvent.create({
      data: {
        action: input.action,
        outcome: input.outcome,
        actorUserId: input.actorUserId ?? null,
        householdId: input.householdId ?? null,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        requestId: input.requestId ?? null,
        metadata: input.metadata ?? {},
      },
    });
  }
}

import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK } from '../config/env.token.js';
import type { Clock } from './clock.js';
import { ApiError } from './errors.js';
import { PrismaService } from './prisma.service.js';
import type { Db } from './audit.service.js';

export type OperationCtx = { householdId: string; userId: string };
type Replay<T> = { item: T; replayed: boolean };

@Injectable()
export class IdempotencyService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  fingerprint(body: unknown): string {
    return createHash('sha256').update(JSON.stringify(body)).digest('hex');
  }
  validate(key: string): void {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key || ''))
      throw new ApiError(400, 'validation_failed', 'Valid Idempotency-Key required.');
  }
  async replay<T>(
    ctx: OperationCtx,
    operation: string,
    key: string,
    fingerprint: string,
    load: (id: string) => Promise<T>,
  ): Promise<Replay<T> | null> {
    this.validate(key);
    await this.prisma.db.idempotencyKey.deleteMany({
      where: {
        householdId: ctx.householdId,
        userId: ctx.userId,
        operation,
        key,
        expiresAt: { lte: this.clock.now() },
      },
    });
    const old = await this.prisma.db.idempotencyKey.findUnique({
      where: {
        householdId_userId_operation_key: {
          householdId: ctx.householdId,
          userId: ctx.userId,
          operation,
          key,
        },
      },
    });
    if (!old) return null;
    if (old.requestFingerprint !== fingerprint)
      throw new ApiError(422, 'idempotency_key_reused', 'Use a new key for a different request.');
    return { item: await load(old.resourceId), replayed: true };
  }
  async record(
    db: Db,
    ctx: OperationCtx,
    operation: string,
    key: string,
    fingerprint: string,
    resourceId: string,
  ): Promise<void> {
    await db.idempotencyKey.create({
      data: {
        householdId: ctx.householdId,
        userId: ctx.userId,
        operation,
        key,
        requestFingerprint: fingerprint,
        resourceId,
        expiresAt: new Date(this.clock.now().getTime() + 86400000),
      },
    });
  }
  async run<T>(
    ctx: OperationCtx,
    operation: string,
    key: string,
    body: unknown,
    load: (id: string) => Promise<T>,
    create: (tx: Db) => Promise<string>,
  ): Promise<Replay<T>> {
    const fingerprint = this.fingerprint(body);
    const prior = await this.replay(ctx, operation, key, fingerprint, load);
    if (prior) return prior;
    try {
      const id = await this.prisma.db.$transaction(async (tx) => {
        const resourceId = await create(tx);
        await this.record(tx, ctx, operation, key, fingerprint, resourceId);
        return resourceId;
      });
      return { item: await load(id), replayed: false };
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        const concurrent = await this.replay(ctx, operation, key, fingerprint, load);
        if (concurrent) return concurrent;
      }
      throw error;
    }
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { CLOCK } from '../config/env.token.js';
import type { Clock } from '../common/clock.js';
import { PrismaService } from '../common/prisma.service.js';
import { effectiveStatus } from './entitlement.js';
import type { EffectiveStatus } from './entitlement.js';

export interface EntitlementView {
  status: EffectiveStatus;
  trialEndsAt: string;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  planCode: string | null;
}

@Injectable()
export class EntitlementService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** A household without a subscription row has no entitlement (fail closed). */
  async statusFor(householdId: string): Promise<EffectiveStatus> {
    const sub = await this.prisma.db.subscription.findUnique({ where: { householdId } });
    return sub ? effectiveStatus(sub, this.clock.now()) : 'expired';
  }

  async viewFor(householdId: string): Promise<EntitlementView | null> {
    const sub = await this.prisma.db.subscription.findUnique({ where: { householdId } });
    if (!sub) return null;
    return {
      status: effectiveStatus(sub, this.clock.now()),
      trialEndsAt: sub.trialEndsAt.toISOString(),
      currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
      graceEndsAt: sub.graceEndsAt?.toISOString() ?? null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      planCode: sub.planCode,
    };
  }
}

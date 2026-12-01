/**
 * Subscription entitlement (docs/03, docs/04, D04). Effective state is computed from timestamps at
 * request time and never depends on a scheduler having run. Phase 1 uses it for the trial; the
 * paid transitions (active / past_due / canceled) are implemented here so the guard is complete,
 * and are driven by billing in Phase 5.
 */
export type EffectiveStatus = 'trialing' | 'active' | 'past_due' | 'expired' | 'canceled';
export type AccessKind = 'read' | 'write' | 'export' | 'billing';

export const GRACE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SubscriptionLike {
  status: EffectiveStatus;
  trialEndsAt: Date;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
}

export function effectiveStatus(sub: SubscriptionLike, now: Date): EffectiveStatus {
  const t = now.getTime();
  switch (sub.status) {
    case 'trialing':
      // Trial expiry goes directly to expired (docs/04).
      return t < sub.trialEndsAt.getTime() ? 'trialing' : 'expired';
    case 'active': {
      const end = sub.currentPeriodEnd?.getTime();
      if (end === undefined || t < end) return 'active';
      if (sub.cancelAtPeriodEnd) return 'canceled';
      const grace = sub.graceEndsAt?.getTime() ?? end + GRACE_DAYS * DAY_MS;
      return t < grace ? 'past_due' : 'expired';
    }
    case 'past_due': {
      const end = sub.currentPeriodEnd?.getTime() ?? 0;
      if (sub.cancelAtPeriodEnd && t >= end) return 'canceled';
      const grace = sub.graceEndsAt?.getTime() ?? end + GRACE_DAYS * DAY_MS;
      return t < grace ? 'past_due' : 'expired';
    }
    default:
      return sub.status;
  }
}

/** D04: trialing/active full access; past_due read-only; expired/canceled no regular routes. */
export function allows(status: EffectiveStatus, access: AccessKind): boolean {
  if (access === 'billing') return true;
  if (access === 'export') return true;
  if (status === 'trialing' || status === 'active') return true;
  if (status === 'past_due') return access === 'read';
  return false;
}

export function trialEnd(start: Date, trialDays: number): Date {
  return new Date(start.getTime() + trialDays * DAY_MS);
}

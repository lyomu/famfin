import type { AdminActivityEvent, AdminActivityKind } from '@famfin/contracts';

/**
 * Allowlist for the founder's per-user activity feed. Only these actions are ever returned, with a
 * fixed title; event metadata (amounts, categories, descriptions) never leaves the database.
 */
const EVENTS: Record<string, [AdminActivityKind, string]> = {
  'auth.signup': ['signin', 'Signed up'],
  'auth.email_verified': ['security', 'Verified email address'],
  'auth.login_success': ['signin', 'Signed in'],
  'auth.login_failed': ['signin', 'Failed sign-in'],
  'auth.login_step_up_required': ['signin', 'New device asked for a code'],
  'auth.logout': ['signin', 'Signed out'],
  'auth.password_change': ['security', 'Changed password'],
  'auth.password_reset': ['security', 'Reset password'],
  'auth.refresh_reuse_detected': ['security', 'Session reuse detected'],
  'authz.role_denied': ['security', 'Action refused for their role'],
  'user.profile_update': ['security', 'Updated profile'],
  'user.export': ['security', 'Exported their data'],
  'user.data_rights_request': ['security', 'Sent a data request'],
  'household.switch': ['household', 'Switched household'],
  'household.update': ['household', 'Updated household'],
  'household.invite': ['household', 'Invited a member'],
  'household.invitation_accept': ['household', 'Joined a household'],
  'household.invitation_revoke': ['household', 'Revoked an invitation'],
  'household.member_update': ['household', 'Updated a member'],
  'household.member_remove': ['household', 'Removed a member'],
  'household.ownership_transfer_initiated': ['household', 'Started an ownership transfer'],
  'household.ownership_transfer_accepted': ['household', 'Accepted ownership'],
  'household.ownership_transfer_declined': ['household', 'Declined ownership'],
  'household.ownership_transfer_canceled': ['household', 'Canceled an ownership transfer'],
  'household.closed': ['household', 'Closed a household'],
  'support.create': ['support', 'Opened a support ticket'],
  'support.reply': ['support', 'Replied on a support ticket'],
  'transaction.create': ['finance', 'Added a transaction'],
  'transaction.update': ['finance', 'Edited a transaction'],
  'transaction.delete': ['finance', 'Deleted a transaction'],
  'budget.create': ['finance', 'Added a budget'],
  'budget.update': ['finance', 'Edited a budget'],
  'budget.delete': ['finance', 'Removed a budget'],
  'category.create': ['finance', 'Added a category'],
  'goal.create': ['finance', 'Added a goal'],
  'goal.contribute': ['finance', 'Added to a goal'],
  'goal.reverse': ['finance', 'Reversed a goal contribution'],
  'goal.delete': ['finance', 'Removed a goal'],
  'debt.create': ['finance', 'Added a loan'],
  'debt.repay': ['finance', 'Recorded a loan repayment'],
  'debt.reverse': ['finance', 'Reversed a loan repayment'],
  'debt.delete': ['finance', 'Removed a loan'],
  'bill.create': ['finance', 'Added a bill'],
  'bill.pay': ['finance', 'Recorded a bill payment'],
  'bill.reverse': ['finance', 'Reversed a bill payment'],
  'bill.delete': ['finance', 'Removed a bill'],
  'billing.subscribe_requested': ['finance', 'Started a subscription payment'],
  'billing.subscription_canceled': ['finance', 'Canceled renewal'],
  'report.export': ['finance', 'Exported a report'],
};

/** Operator actions, matched only when this account is the target. */
const OPERATOR_EVENTS: Record<string, string> = {
  'admin.users.suspend': 'Account suspended by operator',
  'admin.users.reactivate': 'Account reactivated by operator',
  'admin.users.revoke_sessions': 'All sessions revoked by operator',
  'admin.users.revoke_session': 'One session revoked by operator',
  'system.users.reactivate': 'Suspension ended automatically',
};

export function activityFilter(userId: string, kind?: AdminActivityKind) {
  const own = Object.keys(EVENTS).filter((action) => !kind || EVENTS[action]![0] === kind);
  return {
    OR: [
      { actorUserId: userId, action: { in: own } },
      ...(!kind || kind === 'security'
        ? [
            {
              targetType: 'users',
              targetId: userId,
              action: { in: Object.keys(OPERATOR_EVENTS) },
            },
          ]
        : []),
    ],
  };
}

export function activityEvent(row: {
  id: string;
  action: string;
  outcome: string;
  occurredAt: Date;
  metadata: unknown;
}): AdminActivityEvent {
  const operator = OPERATOR_EVENTS[row.action];
  const [kind, title] = operator ? (['security', operator] as const) : EVENTS[row.action]!;
  const reason = operator ? (row.metadata as { reason?: unknown } | null)?.reason : null;
  return {
    id: row.id,
    title,
    kind,
    outcome: row.outcome as AdminActivityEvent['outcome'],
    occurredAt: row.occurredAt.toISOString(),
    byOperator: !!operator,
    detail: typeof reason === 'string' ? reason : null,
  };
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox\/|FxiOS/, 'Firefox'],
  [/Chrome\/|CriOS/, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

export function describeDevice(userAgent: string | null): { browser: string; system: string } {
  const find = (list: [RegExp, string][]) =>
    list.find(([pattern]) => pattern.test(userAgent ?? ''))?.[1] ?? 'Unknown';
  return { browser: find(BROWSERS), system: find(SYSTEMS) };
}

const DAY = 86_400_000;
const NAIROBI = 3 * 3_600_000; // UTC+3, no daylight saving

/** UTC instant of Nairobi midnight starting the day `daysAgo` days before today. */
export function nairobiDayStart(now: Date, daysAgo: number): Date {
  return new Date(Math.floor((now.getTime() + NAIROBI) / DAY - daysAgo) * DAY - NAIROBI);
}

export const nairobiDate = (at: Date) =>
  new Date(at.getTime() + NAIROBI).toISOString().slice(0, 10);

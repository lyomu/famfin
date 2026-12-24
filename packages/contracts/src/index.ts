export * from './communications.js';
/**
 * Shared API types. Phase 0 contains only the health contract.
 * From Phase 1 these are generated from / checked against the API's OpenAPI document in CI.
 */
export interface DependencyStatus {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

export interface LiveResponse {
  status: 'ok';
}

export interface ReadyResponse {
  status: 'ok' | 'unavailable';
  dependencies: {
    postgres: DependencyStatus;
    redis: DependencyStatus;
  };
}

export type AdminResource =
  | 'users'
  | 'households'
  | 'subscriptions'
  | 'invoices'
  | 'payments'
  | 'emails'
  | 'privacy'
  | 'holds'
  | 'audit';
export type AdminCell = string | number | boolean | null;
export interface AdminTable {
  title: string;
  columns: { key: string; label: string }[];
  items: Record<string, AdminCell>[];
  page: number;
  limit: number;
  total: number;
}
export interface AdminDetail {
  record: Record<string, AdminCell>;
  related: AdminTable[];
}
export interface AdminProfile {
  id: string;
  fullName: string;
  email: string;
  role: 'platform_owner';
}
export interface AdminOverview {
  users: number;
  households: number;
  disabledUsers: number;
  suspendedHouseholds: number;
  pendingPrivacyRequests: number;
  failedEmails: number;
  paymentIssues: number;
  testCollections: string;
  liveCollections: null;
  subscriptionStates: { status: string; count: number }[];
  pendingEmails: number;
  oldestPendingEmailAt: string | null;
  /** New records in the last 7 days. */
  newUsers: number;
  newHouseholds: number;
  /** Running totals at the end of each of the last 7 Nairobi days, oldest first. */
  usersTrend: number[];
  householdsTrend: number[];
  /** Verified subscription payments per Nairobi day for the last 30 days, oldest first (KES). */
  collectionsDaily: { date: string; amount: string }[];
  /** Verified payments in the last 30 days and the 30 days before that (KES). */
  collections30: string;
  collectionsPrevious30: string;
  /** Percent of completed payment attempts in the last 30 days that succeeded; null if none. */
  collectionRate: number | null;
}
export type DisplayCurrency = 'KES' | 'USD';
export interface PlatformSettingsView {
  currency: DisplayCurrency;
  updatedAt: string;
  updatedBy: string | null;
}
export type AdminActivityKind = 'signin' | 'security' | 'household' | 'support' | 'finance';
export interface AdminActivityEvent {
  id: string;
  title: string;
  kind: AdminActivityKind;
  outcome: 'success' | 'failure' | 'denied';
  occurredAt: string;
  /** True when a platform operator performed the action on this account. */
  byOperator: boolean;
  detail: string | null;
}
export interface AdminActivityPage {
  items: AdminActivityEvent[];
  page: number;
  limit: number;
  total: number;
}

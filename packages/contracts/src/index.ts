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
}

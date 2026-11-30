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

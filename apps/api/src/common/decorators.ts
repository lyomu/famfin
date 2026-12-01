import { SetMetadata } from '@nestjs/common';
import type { MemberRole } from '@famfin/db';

export const PUBLIC_KEY = 'famfin:public';
export const HOUSEHOLD_KEY = 'famfin:household';
export const ROLES_KEY = 'famfin:roles';
export const THROTTLE_KEY = 'famfin:throttle';

/** No authentication required (auth endpoints, health). Everything else is denied by default. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/**
 * Route operates on the ACTIVE household. 'read' needs trialing/active/past_due;
 * 'write' needs trialing/active (docs/03 + D04). Membership is validated on every request.
 */
export const HouseholdScoped = (access: 'read' | 'write' | 'export' | 'billing') =>
  SetMetadata(HOUSEHOLD_KEY, access);

/** Restrict a household-scoped route to these roles. */
export const Roles = (...roles: MemberRole[]) => SetMetadata(ROLES_KEY, roles);

/** Per-IP throttle for unauthenticated/auth routes (limit from RATE_LIMIT_AUTH_PER_MINUTE). */
export const Throttle = (bucket: string) => SetMetadata(THROTTLE_KEY, bucket);

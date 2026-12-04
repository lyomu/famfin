import type { AdminActor } from '../admin/auth.service.js';
import type { Request } from 'express';
import type { MemberRole } from '@famfin/db';

/** Resolved server-side on every request; nothing here comes from the client. */
export interface AuthContext {
  userId: string;
  familyId: string;
  activeHouseholdId: string | null;
}

export interface HouseholdContext {
  householdId: string;
  memberId: string;
  role: MemberRole;
}

export type AppRequest = Request & {
  id?: string;
  admin?: AdminActor;
  auth?: AuthContext;
  household?: HouseholdContext;
};

import { request } from './client';
export type BillingStatus = {
  role: string;
  entitlement: { status: string; daysRemaining?: number; trialEndsAt?: string };
};
export const billingStatus = () => request<BillingStatus>('/billing/status');

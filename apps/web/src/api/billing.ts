import { request } from './client';
export type BillingStatus = {
  role: string;
  canManageBilling: boolean;
  entitlement: {
    status: string;
    trialEndsAt: string;
    currentPeriodEnd: string | null;
    graceEndsAt: string | null;
    cancelAtPeriodEnd: boolean;
    planCode: string | null;
  } | null;
  renewalOptIn: boolean;
  billingPhoneMasked: string | null;
  pendingPaymentId: string | null;
  providerMode: 'none' | 'fake' | 'sandbox';
};
export type Plan = {
  code: 'monthly' | 'annual';
  amount: string;
  currency: 'KES';
  periodDays: number;
};
export type Payment = {
  id: string;
  invoiceId: string;
  status: string;
  msisdnMasked: string;
  initiatedAt: string;
  completedAt: string | null;
};
export type Invoice = {
  id: string;
  planCode: string;
  amount: string;
  currency: string;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
  attempts: (Payment & { receiptMasked: string | null })[];
};
export const billingStatus = () => request<BillingStatus>('/billing/status');
export const billingPlans = () => request<Plan[]>('/billing/plans');
export const billingInvoices = () =>
  request<{ items: Invoice[]; total: number }>('/billing/invoices');
export const billingPayment = (id: string) => request<Payment>(`/billing/payments/${id}`);
export const subscribe = (planCode: Plan['code'], phone: string, key: string) =>
  request<Payment>('/billing/subscribe', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify({ planCode, phone }),
  });
export const retryPayment = (key: string) =>
  request<Payment>('/billing/retry', { method: 'POST', headers: { 'Idempotency-Key': key } });
export const setRenewal = (optIn: boolean, phone?: string) =>
  request<BillingStatus>('/billing/renewal', {
    method: 'PATCH',
    body: JSON.stringify({ optIn, ...(phone ? { phone } : {}) }),
  });
export const setCancellation = (cancelAtPeriodEnd: boolean, key: string) =>
  request<BillingStatus>('/billing/cancel', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify({ cancelAtPeriodEnd }),
  });

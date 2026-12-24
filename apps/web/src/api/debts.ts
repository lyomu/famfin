import { request } from './client';
export type Debt = {
  id: string;
  name: string;
  original: string;
  openingBalance: string;
  balance: string;
  paid: string;
  monthlyPayment: string;
  dueDate: string;
  status: 'active' | 'paid_off';
  archived: boolean;
  createdAt: string;
};
export type Repayment = {
  id: string;
  debtId: string;
  amount: string;
  date: string;
  method: string;
  transactionId: string;
  categoryName: string;
  actor: { userId: string; name: string };
  reversed: boolean;
  reversedAt: string | null;
  reversalReason: string | null;
  createdAt: string;
};
export type List<T> = { items: T[]; page: number; limit: number; total: number };
export const debts = (archived = false) =>
  request<
    List<Debt> & {
      totals: {
        outstanding: string;
        monthlyObligations: string;
        repaid: string;
        overdueCount: number;
        nextDue: string | null;
      };
    }
  >(`/debts?includeArchived=${archived}`);
export const createDebt = (body: {
  name: string;
  original: string;
  balance?: string;
  monthlyPayment: string;
  dueDate: string;
}) => request<Debt>('/debts', { method: 'POST', body: JSON.stringify(body) });
export const patchDebt = (
  id: string,
  body: Partial<{
    name: string;
    original: string;
    balance: string;
    monthlyPayment: string;
    dueDate: string;
    archived: boolean;
  }>,
) => request<Debt>(`/debts/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteDebt = (id: string) => request<void>(`/debts/${id}`, { method: 'DELETE' });
export const repayments = (id: string) => request<List<Repayment>>(`/debts/${id}/repayments`);
export const repay = (
  id: string,
  body: { amount: string; date?: string; categoryId: string; method: string },
  key: string,
) =>
  request<Repayment>(`/debts/${id}/repay`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
export const reverseRepayment = (id: string, entryId: string, reason: string, key: string) =>
  request<Repayment>(`/debts/${id}/repayments/${entryId}/reverse`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(reason ? { reason } : {}),
  });

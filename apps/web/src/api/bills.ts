import { request } from './client';
export type Bill = {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  amount: string;
  dueDate: string;
  status: 'upcoming' | 'overdue' | 'paid';
  paidDate: string | null;
  paymentId: string | null;
  archived: boolean;
  createdAt: string;
};
export type Payment = {
  id: string;
  billId: string;
  amount: string;
  paidDate: string;
  method: string;
  transactionId: string;
  actor: { userId: string; name: string };
  reversed: boolean;
  reversedAt: string | null;
  reversalReason: string | null;
  createdAt: string;
};
export type List<T> = { items: T[]; page: number; limit: number; total: number };
export const bills = (query: Record<string, string> = {}) =>
  request<List<Bill>>(`/bills?${new URLSearchParams(query)}`);
export const createBill = (body: {
  name: string;
  categoryId: string;
  amount: string;
  dueDate: string;
}) => request<Bill>('/bills', { method: 'POST', body: JSON.stringify(body) });
export const patchBill = (
  id: string,
  body: Partial<{
    name: string;
    categoryId: string;
    amount: string;
    dueDate: string;
    archived: boolean;
  }>,
) => request<Bill>(`/bills/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteBill = (id: string) => request<void>(`/bills/${id}`, { method: 'DELETE' });
export const payments = (id: string) => request<List<Payment>>(`/bills/${id}/payments`);
export const payBill = (id: string, body: { method: string; paidDate?: string }, key: string) =>
  request<{ bill: Bill; payment: Payment }>(`/bills/${id}/pay`, {
    method: 'PATCH',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
export const reverseBillPayment = (id: string, reason: string, key: string) =>
  request<Bill>(`/bills/${id}/reverse-payment`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(reason ? { reason } : {}),
  });

import { request } from './client';
export type Transaction = {
  id: string;
  date: string;
  description: string;
  type: 'income' | 'expense';
  method: string;
  amount: string;
  categoryId: string;
  categoryName: string;
  createdBy: { userId: string; name: string };
  canEdit: boolean;
  linked: boolean;
  source: { type: 'bill_payment' | 'debt_repayment'; id: string } | null;
};
export type List<T> = { items: T[]; page: number; limit: number; total: number };
export type TransactionBody = {
  type: 'income' | 'expense';
  amount: string;
  description: string;
  categoryId: string;
  method: string;
  date: string;
};
export const transactions = (query: Record<string, string>) =>
  request<List<Transaction>>(`/transactions?${new URLSearchParams(query)}`);
export const createTransaction = (body: TransactionBody, key: string) =>
  request<Transaction>('/transactions', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
export const patchTransaction = (id: string, body: Partial<TransactionBody>) =>
  request<Transaction>(`/transactions/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteTransaction = (id: string) =>
  request<void>(`/transactions/${id}`, { method: 'DELETE' });

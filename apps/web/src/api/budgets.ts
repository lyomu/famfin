import { request } from './client';
export type Budget = {
  id: string;
  categoryId: string;
  categoryName: string;
  periodMonth: string;
  allocated: string;
  spent: string;
  remaining: string;
  percentUsed: string;
  over: boolean;
};
export type BudgetList = {
  items: Budget[];
  total: number;
  totals: { allocated: string; spent: string; remaining: string };
};
export const budgets = (month: string) => request<BudgetList>(`/budgets?periodMonth=${month}`);
export const createBudget = (body: {
  categoryId: string;
  periodMonth: string;
  allocated: string;
}) => request<Budget>('/budgets', { method: 'POST', body: JSON.stringify(body) });
export const patchBudget = (id: string, allocated: string) =>
  request<Budget>(`/budgets/${id}`, { method: 'PATCH', body: JSON.stringify({ allocated }) });
export const deleteBudget = (id: string) => request<void>(`/budgets/${id}`, { method: 'DELETE' });
export const copyPreviousBudgets = (periodMonth: string) =>
  request<{ copied: number; skipped: number }>('/budgets/copy-previous', {
    method: 'POST',
    body: JSON.stringify({ periodMonth }),
  });

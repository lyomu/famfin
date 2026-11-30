import { request } from './client';
export type Summary = {
  from: string | null;
  to: string | null;
  income: string;
  expenses: string;
  net: string;
  byCategory: { categoryId: string; name: string; type: string; total: string }[];
  monthly: { month: string; income: string; expenses: string }[];
};
export const summary = (period: 'month' | 'all') =>
  request<Summary>(`/reports/summary?period=${period}`);

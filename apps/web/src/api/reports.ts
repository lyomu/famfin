import { download, request } from './client';
export type Summary = {
  from: string | null;
  to: string | null;
  income: string;
  expenses: string;
  net: string;
  byCategory: { categoryId: string; name: string; type: string; total: string }[];
  monthly: { month: string; income: string; expenses: string }[];
  position: {
    goalsSaved: string;
    goalsTarget: string;
    debtOutstanding: string;
    billsUnpaidTotal: string;
    billsOverdueCount: number;
  };
};
export const summary = (period: 'month' | 'all') =>
  request<Summary>(`/reports/summary?period=${period}`);
export const summaryRange = (from: string, to: string) =>
  request<Summary>(`/reports/summary?${new URLSearchParams({ from, to })}`);
export const csvExport = (filters: Record<string, string>) =>
  download(`/reports/export.csv?${new URLSearchParams(filters)}`);
export const jsonExport = () => download('/reports/export.json');

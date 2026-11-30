import type { QueryClient } from '@tanstack/react-query';
export const canManage = (role: string) => role === 'owner' || role === 'administrator';
export const invalidateFinance = (qc: QueryClient) =>
  void qc.invalidateQueries({
    predicate: (q) =>
      ['transactions', 'budgets', 'summary', 'goals', 'debts', 'bills'].includes(
        String(q.queryKey[0]),
      ),
  });
export const operationKey = () => crypto.randomUUID();
export const methodOptions = ['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'];

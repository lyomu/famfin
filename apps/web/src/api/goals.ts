import { request } from './client';
export type Goal = {
  id: string;
  name: string;
  target: string;
  targetDate: string | null;
  openingSaved: string;
  saved: string;
  remaining: string;
  percentSaved: string;
  archived: boolean;
  createdAt: string;
};
export type Contribution = {
  id: string;
  goalId: string;
  amount: string;
  date: string;
  actor: { userId: string; name: string };
  reversed: boolean;
  reversedAt: string | null;
  reversalReason: string | null;
  createdAt: string;
};
export type List<T> = { items: T[]; page: number; limit: number; total: number };
export const goals = (archived = false) =>
  request<List<Goal> & { totals: { saved: string; target: string } }>(
    `/goals?includeArchived=${archived}`,
  );
export const createGoal = (body: {
  name: string;
  target: string;
  targetDate?: string;
  alreadySaved?: string;
}) => request<Goal>('/goals', { method: 'POST', body: JSON.stringify(body) });
export const patchGoal = (
  id: string,
  body: Partial<{ name: string; target: string; targetDate: string | null; archived: boolean }>,
) => request<Goal>(`/goals/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteGoal = (id: string) => request<void>(`/goals/${id}`, { method: 'DELETE' });
export const contributions = (id: string) =>
  request<List<Contribution>>(`/goals/${id}/contributions`);
export const contribute = (id: string, body: { amount: string; date?: string }, key: string) =>
  request<Contribution>(`/goals/${id}/contribute`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
export const reverseContribution = (id: string, entryId: string, reason: string, key: string) =>
  request<Contribution>(`/goals/${id}/contributions/${entryId}/reverse`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(reason ? { reason } : {}),
  });

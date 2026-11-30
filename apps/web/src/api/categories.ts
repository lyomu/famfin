import { request } from './client';
export type Category = {
  id: string;
  name: string;
  type: 'income' | 'expense';
  archivedAt: string | null;
};
export const categories = async (all = false) =>
  (await request<{ items: Category[] }>(`/categories${all ? '?includeArchived=true' : ''}`)).items;
export const createCategory = (body: { name: string; type: 'income' | 'expense' }) =>
  request<Category>('/categories', { method: 'POST', body: JSON.stringify(body) });
export const patchCategory = (id: string, body: { name?: string; archived?: boolean }) =>
  request<Category>(`/categories/${id}`, { method: 'PATCH', body: JSON.stringify(body) });

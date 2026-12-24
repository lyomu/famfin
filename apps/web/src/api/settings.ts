import { request } from './client';

export type Preferences = {
  billReminders: boolean;
  budgetAlerts: boolean;
  billingEmails: boolean;
  productUpdates: boolean;
};
export const preferences = () => request<Preferences>('/notifications/preferences');
export const patchPreferences = (body: Partial<Preferences>) =>
  request<Preferences>('/notifications/preferences', {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
export const patchProfile = (fullName: string) =>
  request<{ fullName: string }>('/users/me', {
    method: 'PATCH',
    body: JSON.stringify({ fullName }),
  });

export type DataRightsRequest = {
  id: string;
  type: 'erasure' | 'export';
  status: 'pending' | 'completed' | 'declined' | 'canceled';
  requestedAt: string;
  resolvedAt: string | null;
};
export const dataRequests = () => request<DataRightsRequest[]>('/users/me/data-requests');
export const submitDataRequest = (type: 'erasure' | 'export') =>
  request<DataRightsRequest>('/users/me/data-requests', {
    method: 'POST',
    body: JSON.stringify({ type }),
  });

export const setAvatar = (dataUrl: string) =>
  request<void>('/users/me/avatar', { method: 'PUT', body: JSON.stringify({ dataUrl }) });
export const removeAvatar = () => request<void>('/users/me/avatar', { method: 'DELETE' });

export type Session = {
  id: string;
  lastRefreshedAt: string;
  userAgent: string | null;
  current: boolean;
};
export const sessions = () => request<Session[]>('/users/me/sessions');
export const revokeSession = (id: string) =>
  request<void>(`/users/me/sessions/${id}`, { method: 'DELETE' });
export const changePassword = (currentPassword: string, newPassword: string) =>
  request<void>('/users/me/password/change', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });

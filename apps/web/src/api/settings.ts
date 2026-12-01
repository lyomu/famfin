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

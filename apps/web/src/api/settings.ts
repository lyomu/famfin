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

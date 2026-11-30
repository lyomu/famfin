import { request } from './client';
export type Household = {
  householdId: string;
  name: string;
  role: 'owner' | 'administrator' | 'contributor' | 'viewer';
  active: boolean;
};
export type Me = {
  id: string;
  email: string;
  fullName: string;
  activeHouseholdId: string | null;
  households: Household[];
};
export const me = () => request<Me>('/users/me');
export const households = () => request<Household[]>('/households');
export const switchHousehold = (id: string) =>
  request(`/households/${id}/switch`, { method: 'POST' });
export const acceptInvite = (token: string) =>
  request('/household/invitations/accept', { method: 'POST', body: JSON.stringify({ token }) });

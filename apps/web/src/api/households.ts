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
export type Member = {
  id: string;
  name: string;
  email?: string;
  relationship: string | null;
  role: Household['role'];
  monthlyContribution: string;
  joinedAt: string;
};
export type Invitation = {
  id: string;
  email: string;
  role: string;
  relationship: string | null;
  expiresAt: string;
};
export const household = () =>
  request<{ id: string; name: string; currency: string; role: string }>('/household');
export const members = () => request<Member[]>('/household/members');
export const invitations = () => request<Invitation[]>('/household/invitations');
export const invite = (body: {
  email: string;
  role: 'administrator' | 'contributor' | 'viewer';
  relationship?: string;
}) => request<Invitation>('/household/invite', { method: 'POST', body: JSON.stringify(body) });
export const revokeInvite = (id: string) =>
  request<void>(`/household/invitations/${id}`, { method: 'DELETE' });
export const patchMember = (
  id: string,
  body: Partial<{
    role: 'administrator' | 'contributor' | 'viewer';
    relationship: string;
    monthlyContribution: string;
  }>,
) => request<Member>(`/household/members/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const removeMember = (id: string) =>
  request<void>(`/household/members/${id}`, { method: 'DELETE' });
export const renameHousehold = (name: string) =>
  request('/household', { method: 'PATCH', body: JSON.stringify({ name }) });

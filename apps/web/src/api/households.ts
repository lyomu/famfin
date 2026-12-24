import { request } from './client';
export type Household = {
  householdId: string;
  name: string;
  role: 'owner' | 'administrator' | 'contributor' | 'viewer';
  active: boolean;
  suspended: boolean;
};
export type Me = {
  id: string;
  email: string;
  fullName: string;
  activeHouseholdId: string | null;
  currency: 'KES' | 'USD';
  avatarUpdatedAt: string | null;
  households: Household[];
};
export const myAvatar = () => request<{ dataUrl: string | null }>('/users/me/avatar');
export const memberAvatar = (id: string) =>
  request<{ dataUrl: string | null }>(`/household/members/${id}/avatar`);
export const me = () => request<Me>('/users/me');
export const households = () => request<Household[]>('/households');
export const switchHousehold = (id: string) =>
  request(`/households/${id}/switch`, { method: 'POST' });
export const acceptInvite = (token: string) =>
  request('/household/invitations/accept', { method: 'POST', body: JSON.stringify({ token }) });
export type Member = {
  id: string;
  userId?: string;
  name: string;
  email?: string;
  relationship: string | null;
  role: Household['role'];
  monthlyContribution: string;
  joinedAt: string;
  avatarUpdatedAt: string | null;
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

export type PendingTransfer = {
  id: string;
  toUserId: string;
  toName: string;
  toEmail: string;
  fromName: string;
  createdAt: string;
};
export const pendingTransfer = () =>
  request<PendingTransfer | null>('/household/transfer-ownership');
export const initiateTransfer = (body: { toUserId: string; password: string }) =>
  request<{ id: string; status: string }>('/household/transfer-ownership', {
    method: 'POST',
    body: JSON.stringify(body),
  });
export const cancelTransfer = (id: string) =>
  request<void>(`/household/transfer-ownership/${id}`, { method: 'DELETE' });
export const acceptTransfer = (id: string) =>
  request<{ householdId: string }>(`/household/transfer-ownership/${id}/accept`, {
    method: 'POST',
  });
export const declineTransfer = (id: string) =>
  request<void>(`/household/transfer-ownership/${id}/decline`, { method: 'POST' });
export const closeHousehold = (body: { password: string; confirmName: string }) =>
  request<{ closed: boolean }>('/household/close', { method: 'POST', body: JSON.stringify(body) });

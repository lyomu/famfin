import { request, setAccessToken } from './client';
export type Session = {
  status: 'authenticated';
  accessToken: string;
  activeHouseholdId: string | null;
};
export async function signup(body: {
  email: string;
  password: string;
  fullName: string;
  householdName?: string;
  inviteToken?: string;
}) {
  return request<{ challengeId: string; verificationRequired?: boolean }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
export async function login(body: { email: string; password: string }) {
  const result = await request<
    Session | { status: 'otp_required' | 'verification_required'; challengeId: string }
  >('/auth/login', { method: 'POST', body: JSON.stringify(body) });
  if (result.status === 'authenticated') setAccessToken(result.accessToken);
  return result;
}
export async function verify(challengeId: string, code: string) {
  const result = await request<Session>('/auth/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  });
  setAccessToken(result.accessToken);
  return result;
}
export const resend = (challengeId: string) =>
  request('/auth/otp/resend', { method: 'POST', body: JSON.stringify({ challengeId }) });
export const forgot = (email: string) =>
  request<{ challengeId: string }>('/auth/password/forgot', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
export const reset = (challengeId: string, code: string, newPassword: string) =>
  request('/auth/password/reset', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code, newPassword }),
  });
export const verifyResetCode = (challengeId: string, code: string) =>
  request<void>('/auth/password/verify-code', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  });

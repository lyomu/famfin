export type TemplateName = 'otp_code' | 'member_invited';

export interface OtpCodeVars {
  code: string;
  purpose: 'signup' | 'login' | 'password_reset';
  expiresInMinutes: number;
}
export interface MemberInvitedVars {
  inviterName: string;
  householdName: string;
  acceptUrl: string;
  expiresInDays: number;
}

export interface RenderedEmail {
  subject: string;
  text: string;
}

const purposeText: Record<OtpCodeVars['purpose'], string> = {
  signup: 'verify your email address',
  login: 'confirm this new sign-in',
  password_reset: 'reset your password',
};

export function renderOtp(v: OtpCodeVars): RenderedEmail {
  return {
    subject: `Your FamFin verification code`,
    text:
      `Use this code to ${purposeText[v.purpose]}: ${v.code}\n\n` +
      `It expires in ${v.expiresInMinutes} minutes. FamFin will never ask you for this code by phone or chat.\n` +
      `If you did not request it, you can ignore this email.\n`,
  };
}

export function renderMemberInvited(v: MemberInvitedVars): RenderedEmail {
  return {
    subject: `${v.inviterName} invited you to the ${v.householdName} household on FamFin`,
    text:
      `${v.inviterName} invited you to join "${v.householdName}" on FamFin.\n\n` +
      `Accept the invitation: ${v.acceptUrl}\n\n` +
      `The link expires in ${v.expiresInDays} days. Sign in (or create an account) with this email address to accept.\n`,
  };
}

/** a***@example.com style masking for logs. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

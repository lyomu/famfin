export type TemplateName =
  | 'support_reply'
  | 'product_announcement'
  | 'otp_code'
  | 'member_invited'
  | 'welcome'
  | 'trial_started'
  | 'trial_ending_soon'
  | 'trial_ended'
  | 'bill_due_reminder'
  | 'budget_threshold_alert'
  | 'payment_receipt'
  | 'payment_failed'
  | 'subscription_renewing_soon'
  | 'subscription_canceled'
  | 'ownership_transfer_requested'
  | 'ownership_transfer_completed'
  | 'household_closed'
  | 'account_suspended';

export interface OtpCodeVars {
  code: string;
  purpose: 'signup' | 'login' | 'password_reset' | 'admin_login';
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
  admin_login: 'sign in to the FamFin founder console',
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

export function renderNotification(
  name: Exclude<TemplateName, 'otp_code' | 'member_invited'>,
  v: Record<string, string>,
): RenderedEmail {
  switch (name) {
    case 'support_reply':
      return {
        subject: 'Your FamFin support conversation has an update',
        text: `There is an update to a private support conversation. Sign in to read and reply:\n${v.url}\n`,
      };
    case 'product_announcement':
      return {
        subject: v.title ?? '',
        text: `${v.body}\n\nUnsubscribe from product updates: ${v.unsubscribeUrl}\nSecurity and billing messages remain enabled.\n`,
      };
    case 'welcome':
      return {
        subject: 'Welcome to FamFin',
        text: `Welcome, ${v.name}. Your FamFin account is ready.\n`,
      };
    case 'trial_started':
      return {
        subject: 'Your FamFin trial has started',
        text: `Your household trial has started. It ends on ${v.date}.\n`,
      };
    case 'trial_ending_soon':
      return {
        subject: 'Your FamFin trial ends soon',
        text: `Your household trial ends on ${v.date}.\n`,
      };
    case 'trial_ended':
      return {
        subject: 'Your FamFin trial has ended',
        text: 'Your household trial has ended. The owner can review subscription options when billing is available.\n',
      };
    case 'bill_due_reminder':
      return {
        subject: 'FamFin bill reminder',
        text: `Your household bill "${v.name}" is due ${v.date}. Recorded payments in FamFin do not send money.\n`,
      };
    case 'budget_threshold_alert':
      return {
        subject: 'FamFin budget alert',
        text: `Your household budget for ${v.category} reached ${v.threshold}% of its allocation in ${v.month}.\n`,
      };
    case 'payment_receipt':
      return {
        subject: 'FamFin subscription payment received',
        text: `Your FamFin subscription payment for invoice ${v.invoiceId} was verified.\n`,
      };
    case 'payment_failed':
      return {
        subject: 'FamFin subscription payment failed',
        text: `Your payment for invoice ${v.invoiceId} was not completed. You can retry from Billing.\n`,
      };
    case 'subscription_renewing_soon':
      return {
        subject: 'FamFin subscription renewing soon',
        text: `Your FamFin subscription period ends on ${v.date}. A renewal prompt requires your approval on your phone.\n`,
      };
    case 'subscription_canceled':
      return {
        subject: 'FamFin subscription ended',
        text: 'Your FamFin subscription has ended. The household owner can renew from Billing.\n',
      };
    case 'ownership_transfer_requested':
      return {
        subject: `${v.fromName} wants to make you the Owner of ${v.householdName}`,
        text:
          `${v.fromName} asked to transfer ownership of the "${v.householdName}" household to you on FamFin.\n\n` +
          `Sign in and open Household to accept or decline. No action is taken until you respond.\n`,
      };
    case 'ownership_transfer_completed':
      return {
        subject: `Ownership of ${v.householdName} has changed`,
        text: `${v.toName} is now the Owner of "${v.householdName}" on FamFin.\n`,
      };
    case 'account_suspended':
      return {
        subject: 'Your FamFin account has been suspended',
        text:
          `Your FamFin account has been suspended and you have been signed out. ` +
          (v.until ? `Access returns on ${v.until.slice(0, 10)}. ` : '') +
          `Contact FamFin support if you believe this is a mistake.\n`,
      };
    case 'household_closed':
      return {
        subject: `${v.householdName} has been closed`,
        text:
          `The "${v.householdName}" household was closed on FamFin. Its records are retained ` +
          `under the household's data retention schedule and are no longer accessible in the app.\n`,
      };
  }
}

/** a***@example.com style masking for logs. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

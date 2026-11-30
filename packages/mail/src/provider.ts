import nodemailer from 'nodemailer';

export interface MailMessage {
  to: string;
  from: string;
  subject: string;
  text: string;
}
export interface MailProvider {
  readonly name: string;
  send(message: MailMessage): Promise<{ providerMessageId: string }>;
}

/** Local SMTP (Mailpit). A fake provider: gated behind ENABLE_FAKE_PROVIDERS by the env schema. */
export class SmtpLocalProvider implements MailProvider {
  readonly name = 'smtp-local';
  private readonly transport;
  constructor(host: string, port: number) {
    this.transport = nodemailer.createTransport({ host, port, secure: false, ignoreTLS: true });
  }
  async send(message: MailMessage): Promise<{ providerMessageId: string }> {
    const info = await this.transport.sendMail(message);
    return { providerMessageId: String(info.messageId) };
  }
}

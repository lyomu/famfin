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

/** Resend over HTTPS. Errors carry only the status code: never the key, recipient or body. */
export class ResendProvider implements MailProvider {
  readonly name = 'resend';
  constructor(
    private readonly apiKey: string,
    private readonly request: typeof fetch = fetch,
  ) {}
  async send(message: MailMessage): Promise<{ providerMessageId: string }> {
    const res = await this.request('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: `FamFin <${message.from}>`,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw Object.assign(new Error('Resend rejected the message'), {
        code: `resend_${res.status}`,
      });
    }
    const body = (await res.json()) as { id?: unknown };
    return { providerMessageId: String(body.id ?? '') };
  }
}

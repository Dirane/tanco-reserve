import type { Transporter } from 'nodemailer';
import type { EmailMessage, EmailSender } from '../ports';

/** The slice of a nodemailer transport this adapter uses. */
export type MailTransport = Pick<Transporter, 'sendMail'>;

/**
 * Live email over SMTP (nodemailer). Works with any SMTP relay: Mailpit/MailHog locally (free),
 * or a provider's SMTP endpoint (SES SMTP, Postmark, Brevo free tier, ...). SMTP_URL selects it.
 */
export class SmtpEmailSender implements EmailSender {
  readonly name = 'smtp' as const;

  constructor(
    private readonly transport: MailTransport,
    private readonly from: string,
  ) {}

  async send(msg: EmailMessage) {
    const info = await this.transport.sendMail({
      from: this.from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      attachments: (msg.attachments ?? []).map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
      headers: Object.fromEntries(Object.entries(msg.tags ?? {}).map(([k, v]) => [`X-Tanco-${k}`, v])),
    });
    return { messageId: String(info.messageId) };
  }
}

import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import type { EmailMessage, EmailSender } from '../ports';

/** The slice of the SESv2 client this adapter uses. */
export type SesClient = Pick<SESv2Client, 'send'>;

/**
 * Live email via Amazon SES v2 (SendEmail, "Simple" content with optional attachments).
 * Credentials come from the default AWS chain (env vars, profile, or the instance/task role).
 */
export class SesEmailSender implements EmailSender {
  readonly name = 'ses' as const;

  constructor(
    private readonly client: SesClient,
    private readonly from: string,
    private readonly configurationSet?: string,
  ) {}

  async send(msg: EmailMessage) {
    const out = await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [msg.to] },
        ConfigurationSetName: this.configurationSet,
        EmailTags: Object.entries(msg.tags ?? {}).map(([Name, Value]) => ({
          Name,
          Value: Value.replace(/[^A-Za-z0-9_-]/g, '_'),
        })),
        Content: {
          Simple: {
            Subject: { Data: msg.subject, Charset: 'UTF-8' },
            Body: { Html: { Data: msg.html, Charset: 'UTF-8' }, Text: { Data: msg.text, Charset: 'UTF-8' } },
            Attachments: msg.attachments?.length
              ? msg.attachments.map((a) => ({
                  FileName: a.filename,
                  ContentType: a.contentType,
                  RawContent: Buffer.from(a.content, 'utf8'),
                  ContentDisposition: 'ATTACHMENT' as const,
                }))
              : undefined,
          },
        },
      }),
    );
    return { messageId: out.MessageId ?? 'ses_unknown' };
  }
}

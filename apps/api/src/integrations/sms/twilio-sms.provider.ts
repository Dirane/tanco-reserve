import type { Twilio } from 'twilio';
import type { SmsMessage, SmsProvider } from '../ports';

/** The slice of the Twilio client this adapter uses. */
export type TwilioClient = { messages: Pick<Twilio['messages'], 'create'> };

/** Live SMS via Twilio Programmable Messaging. TWILIO_FROM is a number or a Messaging Service SID (MG...). */
export class TwilioSmsProvider implements SmsProvider {
  readonly name = 'twilio' as const;

  constructor(
    private readonly client: TwilioClient,
    private readonly from: string,
  ) {}

  async send(msg: SmsMessage) {
    const sender = this.from.startsWith('MG') ? { messagingServiceSid: this.from } : { from: this.from };
    const m = await this.client.messages.create({ to: msg.to, body: msg.body, ...sender });
    return { messageId: m.sid };
  }
}

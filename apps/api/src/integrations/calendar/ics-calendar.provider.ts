import { Injectable } from '@nestjs/common';
import type { CalendarEvent, CalendarProvider } from '../ports';
import { buildIcs } from './ics';

/**
 * Free calendar option (default, CALENDAR_MODE=ics): no account, no keys. Diners get an .ics
 * attachment / download link; there is no server-side calendar to push to, so sync is a no-op.
 */
@Injectable()
export class IcsCalendarProvider implements CalendarProvider {
  readonly name = 'ics' as const;

  toIcs(ev: CalendarEvent): string {
    return buildIcs(ev);
  }

  async pushEvent(): Promise<{ externalEventId: string } | null> {
    return null;
  }

  async updateEvent(): Promise<void> {}

  async deleteEvent(): Promise<void> {}

  async listBusy(): Promise<{ start: Date; end: Date }[]> {
    return [];
  }
}

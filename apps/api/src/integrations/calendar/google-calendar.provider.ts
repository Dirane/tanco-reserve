import { Logger } from '@nestjs/common';
import { auth, calendar, type calendar_v3 } from '@googleapis/calendar';
import { decrypt, encrypt } from '../../common/crypto';
import type { PrismaService } from '../../db/prisma.service';
import type { CalendarEvent, CalendarProvider } from '../ports';
import { buildIcs } from './ics';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Tokens as stored (encrypted) in CalendarConnection.encryptedToken. */
export interface GoogleTokens {
  access_token?: string | null;
  refresh_token?: string | null;
  expiry_date?: number | null;
  scope?: string;
  token_type?: string | null;
}

export type CalendarApi = Pick<calendar_v3.Calendar, 'events' | 'freebusy'>;

/** Builds an authenticated Calendar API client; tokens refreshed by Google are passed to onTokens. */
export type CalendarClientFactory = (tokens: GoogleTokens, onTokens: (t: GoogleTokens) => void) => CalendarApi;

export const GOOGLE_CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.freebusy'];

export function defaultCalendarClientFactory(cfg: GoogleOAuthConfig): CalendarClientFactory {
  return (tokens, onTokens) => {
    const oauth = new auth.OAuth2(cfg.clientId, cfg.clientSecret, cfg.redirectUri);
    oauth.setCredentials(tokens);
    oauth.on('tokens', (t) => onTokens({ ...tokens, ...t, refresh_token: t.refresh_token ?? tokens.refresh_token }));
    return calendar({ version: 'v3', auth: oauth });
  };
}

/**
 * Google Calendar event id: 5-1024 chars of base32hex (a-v, 0-9). Derived from our uid so a
 * retried insert hits 409 "duplicate" instead of creating a second event.
 */
export function googleEventId(uid: string): string {
  return `tr${Buffer.from(uid, 'utf8').toString('hex')}`.toLowerCase();
}

/**
 * Live calendar option (CALENDAR_MODE=google, free tier of the Google Calendar API). Each
 * restaurant connects its own Google account (OAuth); the token is stored encrypted in
 * CalendarConnection. Restaurants without a connection fall back to .ics only (no-op sync).
 */
export class GoogleCalendarProvider implements CalendarProvider {
  readonly name = 'google' as const;
  private readonly log = new Logger('GoogleCalendar');

  constructor(
    private readonly prisma: PrismaService,
    private readonly clientFactory: CalendarClientFactory,
  ) {}

  toIcs(ev: CalendarEvent): string {
    return buildIcs(ev);
  }

  private async client(restaurantId: string): Promise<{ api: CalendarApi; calendarId: string } | null> {
    const conn = await this.prisma.system.calendarConnection.findUnique({ where: { restaurantId } });
    if (!conn || conn.provider !== 'google' || conn.status !== 'CONNECTED' || !conn.encryptedToken) return null;
    const tokens = JSON.parse(decrypt(conn.encryptedToken)) as GoogleTokens;
    const api = this.clientFactory(tokens, (t) => {
      this.prisma.system.calendarConnection
        .update({ where: { restaurantId }, data: { encryptedToken: encrypt(JSON.stringify(t)) } })
        .catch((e) => this.log.warn(`could not store refreshed token: ${String(e)}`));
    });
    return { api, calendarId: conn.calendarId ?? 'primary' };
  }

  private body(ev: CalendarEvent): calendar_v3.Schema$Event {
    return {
      summary: ev.title,
      description: ev.url ? `${ev.description}\n\n${ev.url}` : ev.description,
      location: ev.location ?? undefined,
      start: { dateTime: ev.start.toISOString(), timeZone: ev.timeZone },
      end: { dateTime: ev.end.toISOString(), timeZone: ev.timeZone },
      iCalUID: ev.uid,
      source: ev.url ? { title: 'Tanco Reserve', url: ev.url } : undefined,
    };
  }

  private async touch(restaurantId: string) {
    await this.prisma.system.calendarConnection.update({ where: { restaurantId }, data: { lastSyncAt: new Date() } });
  }

  async pushEvent(restaurantId: string, ev: CalendarEvent) {
    const c = await this.client(restaurantId);
    if (!c) return null;
    const id = googleEventId(ev.uid);
    try {
      const res = await c.api.events.insert({ calendarId: c.calendarId, requestBody: { ...this.body(ev), id } });
      await this.touch(restaurantId);
      return { externalEventId: res.data.id ?? id };
    } catch (e) {
      // Already created by an earlier attempt: make it match and reuse it.
      if ((e as { code?: number }).code === 409) {
        await c.api.events.update({ calendarId: c.calendarId, eventId: id, requestBody: this.body(ev) });
        await this.touch(restaurantId);
        return { externalEventId: id };
      }
      throw e;
    }
  }

  async updateEvent(restaurantId: string, externalEventId: string, ev: CalendarEvent) {
    const c = await this.client(restaurantId);
    if (!c) return;
    await c.api.events.update({ calendarId: c.calendarId, eventId: externalEventId, requestBody: this.body(ev) });
    await this.touch(restaurantId);
  }

  async deleteEvent(restaurantId: string, externalEventId: string) {
    const c = await this.client(restaurantId);
    if (!c) return;
    try {
      await c.api.events.delete({ calendarId: c.calendarId, eventId: externalEventId });
    } catch (e) {
      const code = (e as { code?: number }).code;
      if (code !== 404 && code !== 410) throw e; // already gone: fine
    }
    await this.touch(restaurantId);
  }

  async listBusy(restaurantId: string, from: Date, to: Date) {
    const c = await this.client(restaurantId);
    if (!c) return [];
    const res = await c.api.freebusy.query({
      requestBody: { timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: c.calendarId }] },
    });
    const busy = res.data.calendars?.[c.calendarId]?.busy ?? [];
    return busy
      .filter((b) => b.start && b.end)
      .map((b) => ({ start: new Date(b.start!), end: new Date(b.end!) }));
  }
}

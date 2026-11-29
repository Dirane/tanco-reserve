import { Injectable } from '@nestjs/common';
import type { Restaurant } from '@prisma/client';
import type { BookingLookupInput } from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { OutboxService } from '../core/outbox.service';

/** Bookings a guest can still view or change, and so may ask a link for. */
const UPCOMING = ['PENDING_PAYMENT', 'PENDING_APPROVAL', 'CONFIRMED'] as const;
/** At most this many bookings per request get a link email. */
export const LOOKUP_MAX_BOOKINGS = 5;
/** Link emails are de-duplicated per booking per hour (the hour index is the notification version). */
export const LOOKUP_WINDOW_MS = 3_600_000;

/**
 * "Find my booking": emails the manage link of every upcoming booking held under an email address.
 * The answer never says whether anything was found (no account or booking enumeration); the link only
 * ever goes to the address on the booking, through the outbox and the normal notification pipeline.
 */
@Injectable()
export class BookingLookupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  async request(r: Restaurant, input: BookingLookupInput, now = new Date()) {
    await this.prisma.tenantTx(r.id, async (tx) => {
      const guest = await tx.guest.findUnique({ where: { restaurantId_email: { restaurantId: r.id, email: input.email } }, select: { id: true } });
      if (!guest) return;
      const bookings = await tx.reservation.findMany({
        where: { guestId: guest.id, status: { in: [...UPCOMING] }, endAt: { gt: now } },
        orderBy: { startAt: 'asc' },
        take: LOOKUP_MAX_BOOKINGS,
        select: { id: true },
      });
      const version = Math.floor(now.getTime() / LOOKUP_WINDOW_MS);
      for (const b of bookings) await this.outbox.emit(tx, r.id, 'booking.link_requested.v1', { reservationId: b.id, version });
    });
    return { status: 'requested' as const };
  }
}

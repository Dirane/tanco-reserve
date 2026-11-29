import { Injectable } from '@nestjs/common';
import type { Restaurant, WaitlistEntry, WaitlistStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import type { WaitlistJoinInput } from '@tanco/shared';
import { env } from '../config/env';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AppError, Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { AuditService, GUEST_ACTOR, type Actor } from '../core/audit.service';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { serviceRef, waitlistReference } from './booking.util';
import { WaitlistOfferService } from './waitlist-offer.service';

export const claimUrl = (slug: string, holdToken: string) => `${env().PUBLIC_BOOKING_URL}/${slug}/claim/${holdToken}`;

/** Waitlist: public join / status / cancel, staff list / offer / cancel (design §6, §7). */
@Injectable()
export class WaitlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly offers: WaitlistOfferService,
    private readonly state: ReservationStateService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private async position(tx: Tx, e: WaitlistEntry) {
    if (e.status !== 'WAITING') return null;
    const ahead = await tx.waitlistEntry.count({
      where: { status: 'WAITING', date: e.date, serviceId: e.serviceId, sessionId: e.sessionId, createdAt: { lt: e.createdAt } },
    });
    return ahead + 1;
  }

  async join(r: Restaurant, input: WaitlistJoinInput) {
    const today = DateTime.now().setZone(r.timeZone).toISODate()!;
    if (input.date < today) throw Errors.validation([{ path: 'date', message: 'Date is in the past' }]);
    return this.prisma.tenantTx(r.id, async (tx) => {
      let serviceId = input.service_id ?? null;
      const sessionId = input.session_id ?? null;
      if (sessionId) {
        const session = await tx.session.findUnique({ where: { id: sessionId } });
        if (!session || (serviceId && session.serviceId !== serviceId)) throw Errors.notFound('Session');
        if (session.status !== 'SCHEDULED') throw Errors.policy('This session was cancelled');
        serviceId = session.serviceId;
      }
      if (serviceId) {
        const service = await tx.service.findUnique({ where: { id: serviceId } });
        if (!service || !service.active || !service.onlineBookable) throw Errors.notFound('Service');
        if (input.party_size > service.maxQuantity) throw Errors.policy('That quantity cannot be booked online', { reason: 'QUANTITY_TOO_LARGE' });
      } else {
        const rules = await tx.bookingRules.findUnique({ where: { restaurantId: r.id } });
        if (!rules) throw Errors.validation([{ path: 'service_id', message: 'service_id is required for this business' }]);
        if (input.party_size > rules.maxParty) throw Errors.policy('Party too large to book online, please call', { reason: 'PARTY_TOO_LARGE', phone: r.phone });
      }
      const entry = await tx.waitlistEntry.create({
        data: {
          restaurantId: r.id,
          serviceId,
          sessionId,
          date: input.date,
          partySize: input.party_size,
          preferredFrom: input.preferred_from ?? null,
          preferredTo: input.preferred_to ?? null,
          name: input.guest.name,
          email: input.guest.email ?? null,
          phone: input.guest.phone ?? null,
          note: input.note ?? null,
          token: randomToken(),
        },
      });
      await this.audit.record(tx, r.id, GUEST_ACTOR, 'waitlist.joined', 'WaitlistEntry', entry.id, undefined, {
        serviceId,
        sessionId,
        date: entry.date,
        partySize: entry.partySize,
      });
      await this.outbox.emit(tx, r.id, 'waitlist.joined.v1', { waitlistEntryId: entry.id, serviceId, sessionId, date: entry.date, partySize: entry.partySize });
      return { reference: waitlistReference(entry.id), token: entry.token, status: entry.status, position: await this.position(tx, entry) };
    });
  }

  async publicView(r: Restaurant, token: string) {
    return this.prisma.tenantTx(r.id, async (tx) => {
      const e = await tx.waitlistEntry.findUnique({ where: { token } });
      if (!e) throw Errors.notFound('Waitlist entry');
      const service = e.serviceId ? await tx.service.findUnique({ where: { id: e.serviceId } }) : null;
      const offer = e.status === 'OFFERED' && e.offerReservationId ? await tx.reservation.findUnique({ where: { id: e.offerReservationId } }) : null;
      return {
        reference: waitlistReference(e.id),
        status: e.status,
        date: e.date,
        party_size: e.partySize,
        preferred_from: e.preferredFrom,
        preferred_to: e.preferredTo,
        service: service ? serviceRef(service) : null,
        position: await this.position(tx, e),
        offer:
          offer && offer.status === 'HELD' && offer.holdToken
            ? { expires_at: offer.holdExpiresAt?.toISOString() ?? null, start: offer.startAt.toISOString(), claim_url: claimUrl(r.slug, offer.holdToken) }
            : null,
        restaurant: { slug: r.slug, name: r.name, time_zone: r.timeZone },
      };
    });
  }

  /** Leave the waitlist. An open offer is released (its hold is cancelled, which offers it onwards). */
  private async cancelEntry(tx: Tx, r: Restaurant, e: WaitlistEntry, actor: Actor) {
    if (e.status === 'CANCELLED') return e;
    if (e.status !== 'WAITING' && e.status !== 'OFFERED') throw Errors.policy(`A ${e.status.toLowerCase()} waitlist entry cannot be cancelled`);
    const updated = await tx.waitlistEntry.update({ where: { id: e.id }, data: { status: 'CANCELLED' } });
    if (e.status === 'OFFERED' && e.offerReservationId) {
      const hold = await tx.reservation.findUnique({ where: { id: e.offerReservationId } });
      if (hold?.status === 'HELD') await this.state.transition(tx, hold, 'CANCELLED', actor, { reason: 'waitlist offer declined' });
    }
    await this.audit.record(tx, r.id, actor, 'waitlist.cancelled', 'WaitlistEntry', e.id, { status: e.status }, { status: 'CANCELLED' });
    return updated;
  }

  async publicCancel(r: Restaurant, token: string) {
    await this.prisma.tenantTx(r.id, async (tx) => {
      const e = await tx.waitlistEntry.findUnique({ where: { token } });
      if (!e) throw Errors.notFound('Waitlist entry');
      await this.cancelEntry(tx, r, e, GUEST_ACTOR);
    });
    return this.publicView(r, token);
  }

  /* ---------- staff ---------- */

  private adminView(e: WaitlistEntry, serviceName: string | null) {
    return {
      id: e.id,
      reference: waitlistReference(e.id),
      status: e.status,
      serviceId: e.serviceId,
      serviceName,
      sessionId: e.sessionId,
      date: e.date,
      partySize: e.partySize,
      preferredFrom: e.preferredFrom,
      preferredTo: e.preferredTo,
      name: e.name,
      email: e.email,
      phone: e.phone,
      note: e.note,
      offerReservationId: e.offerReservationId,
      offerExpiresAt: e.offerExpiresAt?.toISOString() ?? null,
      createdAt: e.createdAt.toISOString(),
    };
  }

  async list(r: Restaurant, q: { status?: WaitlistStatus }) {
    return this.prisma.tenantTx(r.id, async (tx) => {
      const rows = await tx.waitlistEntry.findMany({
        where: { restaurantId: r.id, ...(q.status ? { status: q.status } : { status: { in: ['WAITING', 'OFFERED'] } }) },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        take: 500,
      });
      const ids = [...new Set(rows.map((x) => x.serviceId).filter((x): x is string => !!x))];
      const services = ids.length ? await tx.service.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const names = new Map(services.map((s) => [s.id, s.name]));
      return { items: rows.map((e) => this.adminView(e, e.serviceId ? (names.get(e.serviceId) ?? null) : null)) };
    });
  }

  private async one(r: Restaurant, id: string) {
    return this.prisma.tenantTx(r.id, async (tx) => {
      const e = await tx.waitlistEntry.findUnique({ where: { id } });
      if (!e) throw Errors.notFound('Waitlist entry');
      const s = e.serviceId ? await tx.service.findUnique({ where: { id: e.serviceId }, select: { name: true } }) : null;
      return this.adminView(e, s?.name ?? null);
    });
  }

  async offer(r: Restaurant, id: string, actor: Actor) {
    const before = await this.one(r, id);
    if (before.status !== 'WAITING') throw Errors.policy(`A ${before.status.toLowerCase()} waitlist entry cannot be offered`);
    const offered = await this.offers.offerManually(r, id, actor);
    if (!offered) throw new AppError('SLOT_UNAVAILABLE', 409, 'Nothing is free for this entry right now', { reason: 'FULLY_BOOKED' });
    return this.one(r, id);
  }

  async adminCancel(r: Restaurant, id: string, actor: Actor) {
    await this.prisma.tenantTx(r.id, async (tx) => {
      const e = await tx.waitlistEntry.findUnique({ where: { id } });
      if (!e) throw Errors.notFound('Waitlist entry');
      await this.cancelEntry(tx, r, e, actor);
    });
    return this.one(r, id);
  }
}

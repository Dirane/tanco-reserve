import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { BookingSource } from '@prisma/client';
import type { Request, Response } from 'express';
import {
  availabilityQuerySchema,
  cancelSchema,
  confirmBookingSchema,
  createHoldSchema,
  createServiceHoldSchema,
  rescheduleSchema,
  serviceRescheduleSchema,
} from '@tanco/shared';
import { parse } from '../common/zod';
import { IdempotencyService, idempotencyKeyFrom } from '../common/idempotency';
import { ServiceBookingService } from '../booking/service-booking.service';
import { callerOf } from '../booking/tenant-resolver.service';
import { BOOKING_SCOPE, HOLD_SCOPE, PublicService } from './public.service';
import { AVAILABILITY_LIMIT, HOLD_LIMIT } from '../common/rate-limits';


/** WIDGET when called from the embedded widget (public key header or ?embed=1), else HOSTED page. */
function sourceOf(req: Request): BookingSource {
  return req.header('x-tanco-public-key') !== undefined || req.query.embed === '1' || req.query.embed === 'true' ? 'WIDGET' : 'HOSTED';
}

/** A hold body with service_id is a universal (service) hold; anything else is a restaurant table hold. */
const isServiceShaped = (body: unknown) => typeof body === 'object' && body !== null && 'service_id' in body;

@Controller('v1/public')
export class PublicController {
  constructor(
    private readonly svc: PublicService,
    private readonly services: ServiceBookingService,
    private readonly idem: IdempotencyService,
  ) {}

  @Get('tenants/:slug/catalog')
  catalog(@Param('slug') slug: string, @Req() req: Request) {
    return this.svc.catalog(slug, callerOf(req));
  }

  @Get('availability')
  @Throttle(AVAILABILITY_LIMIT)
  availability(@Query() query: unknown, @Req() req: Request) {
    return this.svc.availability(parse(availabilityQuerySchema, query), callerOf(req));
  }

  @Post('booking-holds')
  @Throttle(HOLD_LIMIT)
  async hold(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const key = idempotencyKeyFrom(req.headers);
    const caller = callerOf(req);
    if (isServiceShaped(body)) {
      const input = parse(createServiceHoldSchema, body);
      const restaurant = await this.svc.liveRestaurantBySlug(input.tenant, caller);
      const out = await this.idem.run({ restaurantId: restaurant.id, scope: HOLD_SCOPE, key, body }, async () => ({
        status: 201,
        body: await this.services.createHold(restaurant, input, sourceOf(req)),
      }));
      res.status(out.status);
      return out.body;
    }
    const input = parse(createHoldSchema, body);
    const restaurant = await this.svc.liveRestaurantBySlug(input.tenant, caller);
    const out = await this.idem.run({ restaurantId: restaurant.id, scope: HOLD_SCOPE, key, body }, async () => ({
      status: 201,
      body: await this.svc.createHold(restaurant, input, sourceOf(req)),
    }));
    res.status(out.status);
    return out.body;
  }

  @Post('bookings')
  @Throttle(HOLD_LIMIT)
  async book(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parse(confirmBookingSchema, body);
    const key = idempotencyKeyFrom(req.headers);
    // Replays must work after the hold token was consumed, so resolve via the idempotency row first.
    const restaurant = await this.svc.restaurantForBooking(input.hold_token, callerOf(req), key, body);
    const out = await this.idem.run({ restaurantId: restaurant.id, scope: BOOKING_SCOPE, key, body }, async () => {
      if (restaurant.status !== 'LIVE') throw this.svc.notLive();
      const booking = await this.svc.confirmBooking(restaurant, input, sourceOf(req));
      // Spec §16 PAYMENT_PENDING (202): accepted, but not final until the payment webhook arrives.
      return { status: (booking as { status?: string }).status === 'PENDING_PAYMENT' ? 202 : 201, body: booking };
    });
    res.status(out.status);
    return out.body;
  }

  @Get('bookings/:token')
  async get(@Param('token') token: string, @Req() req: Request) {
    const t = await this.svc.manageTarget(token, callerOf(req));
    return t.isService ? this.services.loadBooking(t.restaurant, token) : this.svc.loadBooking(t.restaurant, token);
  }

  @Post('bookings/:token/reschedule')
  @HttpCode(200)
  @Throttle(HOLD_LIMIT)
  async reschedule(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    const t = await this.svc.manageTarget(token, callerOf(req));
    if (t.isService) {
      const input = parse(serviceRescheduleSchema, body);
      return this.services.reschedule(t.restaurant, token, {
        start: input.start,
        durationMinutes: input.duration_minutes,
        sessionId: input.session_id,
        checkIn: input.check_in,
        checkOut: input.check_out,
      });
    }
    return this.svc.reschedule(t.restaurant, token, parse(rescheduleSchema, body));
  }

  @Post('bookings/:token/cancel')
  @HttpCode(200)
  async cancel(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    const input = parse(cancelSchema, body ?? {});
    const t = await this.svc.manageTarget(token, callerOf(req));
    return t.isService ? this.services.cancel(t.restaurant, token, input.reason) : this.svc.cancel(t.restaurant, token, input.reason);
  }

  @Get('bookings/:token/ics')
  @Header('Cache-Control', 'no-store')
  async ics(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    const t = await this.svc.manageTarget(token, callerOf(req));
    const file = t.isService ? await this.services.ics(t.restaurant, token) : await this.svc.ics(t.restaurant, token);
    res
      .status(200)
      .setHeader('Content-Type', 'text/calendar; charset=utf-8')
      .setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
      .send(file.body);
  }
}

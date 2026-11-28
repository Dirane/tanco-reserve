import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { BookingSource } from '@prisma/client';
import type { Request, Response } from 'express';
import { availabilityQuerySchema, cancelSchema, confirmBookingSchema, createHoldSchema, rescheduleSchema } from '@tanco/shared';
import { parse } from '../common/zod';
import { IdempotencyService, idempotencyKeyFrom } from '../common/idempotency';
import { BOOKING_SCOPE, HOLD_SCOPE, PublicService } from './public.service';

/** Per-route limits; the test suite (NODE_ENV=test) runs effectively unthrottled. */
const isTest = process.env.NODE_ENV === 'test';
const HOLD_LIMIT = { default: { limit: isTest ? 100_000 : 10, ttl: 10 * 60_000 } };
const AVAILABILITY_LIMIT = { default: { limit: isTest ? 100_000 : 60, ttl: 60_000 } };


function publicKey(req: Request): string | undefined {
  const v = req.header('x-tanco-public-key');
  return v === undefined ? undefined : v;
}

/** WIDGET when called from the embedded widget (public key header or ?embed=1), else HOSTED page. */
function sourceOf(req: Request): BookingSource {
  return publicKey(req) !== undefined || req.query.embed === '1' || req.query.embed === 'true' ? 'WIDGET' : 'HOSTED';
}

@Controller('v1/public')
export class PublicController {
  constructor(
    private readonly svc: PublicService,
    private readonly idem: IdempotencyService,
  ) {}

  @Get('tenants/:slug/catalog')
  catalog(@Param('slug') slug: string, @Req() req: Request) {
    return this.svc.catalog(slug, publicKey(req));
  }

  @Get('availability')
  @Throttle(AVAILABILITY_LIMIT)
  availability(@Query() query: unknown, @Req() req: Request) {
    return this.svc.availability(parse(availabilityQuerySchema, query), publicKey(req));
  }

  @Post('booking-holds')
  @Throttle(HOLD_LIMIT)
  async hold(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parse(createHoldSchema, body);
    const key = idempotencyKeyFrom(req.headers);
    const restaurant = await this.svc.liveRestaurantBySlug(input.tenant, publicKey(req));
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
    const restaurant = await this.svc.restaurantForBooking(input.hold_token, publicKey(req), key, body);
    const out = await this.idem.run({ restaurantId: restaurant.id, scope: BOOKING_SCOPE, key, body }, async () => {
      if (restaurant.status !== 'LIVE') throw this.svc.notLive();
      return { status: 201, body: await this.svc.confirmBooking(restaurant, input, sourceOf(req)) };
    });
    res.status(out.status);
    return out.body;
  }

  @Get('bookings/:token')
  async get(@Param('token') token: string, @Req() req: Request) {
    const r = await this.svc.restaurantByManageToken(token, publicKey(req));
    return this.svc.loadBooking(r, token);
  }

  @Post('bookings/:token/reschedule')
  @HttpCode(200)
  @Throttle(HOLD_LIMIT)
  async reschedule(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    const input = parse(rescheduleSchema, body);
    const r = await this.svc.restaurantByManageToken(token, publicKey(req));
    return this.svc.reschedule(r, token, input);
  }

  @Post('bookings/:token/cancel')
  @HttpCode(200)
  async cancel(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    const input = parse(cancelSchema, body ?? {});
    const r = await this.svc.restaurantByManageToken(token, publicKey(req));
    return this.svc.cancel(r, token, input.reason);
  }

  @Get('bookings/:token/ics')
  @Header('Cache-Control', 'no-store')
  async ics(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    const r = await this.svc.restaurantByManageToken(token, publicKey(req));
    const file = await this.svc.ics(r, token);
    res
      .status(200)
      .setHeader('Content-Type', 'text/calendar; charset=utf-8')
      .setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
      .send(file.body);
  }
}

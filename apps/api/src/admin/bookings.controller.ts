import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { adminBookingSchema, adminPatchBookingSchema, adminServiceBookingSchema, adminServiceReschedule, statusChangeSchema } from '@tanco/shared';
import { z } from 'zod';
import { parse } from '../common/zod';
import { IdempotencyService, idempotencyKeyFrom } from '../common/idempotency';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { ServiceBookingService } from '../booking/service-booking.service';
import { AdminBookingsService } from './bookings.service';
import { bookingsQuerySchema, dateQuerySchema, isSearchQuery } from './schemas';

const listQuerySchema = bookingsQuerySchema.extend({ serviceId: z.string().min(1).max(64).optional() });
const isServiceShaped = (body: unknown) => typeof body === 'object' && body !== null && 'serviceId' in body;

/** Bookings and the floor timeline: every member role (OWNER, MANAGER, HOST). */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class BookingsController {
  constructor(
    private readonly bookings: AdminBookingsService,
    private readonly services: ServiceBookingService,
    private readonly idem: IdempotencyService,
  ) {}

  @Get('bookings')
  list(@Tenant() t: TenantContext, @Query() query: unknown) {
    const q = parse(listQuerySchema, query);
    return isSearchQuery(q) ? this.bookings.search(t.restaurant, q) : this.bookings.list(t.restaurant, q);
  }

  @Get('approvals')
  approvals(@Tenant() t: TenantContext) {
    return this.bookings.approvals(t.restaurant);
  }

  @Get('bookings/:id')
  detail(@Tenant() t: TenantContext, @Param('id') id: string) {
    return this.bookings.detail(t.restaurant, id);
  }

  @Post('bookings')
  async create(
    @Tenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = idempotencyKeyFrom(headers);
    const run = isServiceShaped(body)
      ? (() => {
          const input = parse(adminServiceBookingSchema, body);
          return async () => this.bookings.detail(t.restaurant, await this.services.adminCreate(t.restaurant, input, actorOf(u)));
        })()
      : (() => {
          const input = parse(adminBookingSchema, body);
          return () => this.bookings.create(t.restaurant, input, actorOf(u));
        })();
    const r = await this.idem.run({ restaurantId: t.restaurantId, scope: 'POST /v1/admin/bookings', key, body }, async () => ({
      status: 201,
      body: await run(),
    }));
    res.status(r.status);
    return r.body;
  }

  @Patch('bookings/:id')
  async patch(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    if ((await this.bookings.modelOf(t.restaurant, id)) !== 'TABLE_PARTY') {
      await this.services.adminMove(t.restaurant, id, parse(adminServiceReschedule, body), actorOf(u));
      return this.bookings.detail(t.restaurant, id);
    }
    return this.bookings.patch(t.restaurant, id, parse(adminPatchBookingSchema, body), actorOf(u));
  }

  @Post('bookings/:id/status')
  @HttpCode(200)
  status(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.bookings.changeStatus(t.restaurant, id, parse(statusChangeSchema, body), actorOf(u));
  }

  @Get('tables/timeline')
  timeline(@Tenant() t: TenantContext, @Query() query: unknown) {
    return this.bookings.timeline(t.restaurant, parse(dateQuerySchema, query).date);
  }
}

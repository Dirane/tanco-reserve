import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { adminBookingSchema, adminPatchBookingSchema, statusChangeSchema } from '@tanco/shared';
import { parse } from '../common/zod';
import { IdempotencyService, idempotencyKeyFrom } from '../common/idempotency';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { AdminBookingsService } from './bookings.service';
import { bookingsQuerySchema, dateQuerySchema } from './schemas';

/** Bookings and the floor timeline: every member role (OWNER, MANAGER, HOST). */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class BookingsController {
  constructor(
    private readonly bookings: AdminBookingsService,
    private readonly idem: IdempotencyService,
  ) {}

  @Get('bookings')
  list(@Tenant() t: TenantContext, @Query() query: unknown) {
    return this.bookings.list(t.restaurant, parse(bookingsQuerySchema, query));
  }

  @Post('bookings')
  async create(
    @Tenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parse(adminBookingSchema, body);
    const key = idempotencyKeyFrom(headers);
    const r = await this.idem.run({ restaurantId: t.restaurantId, scope: 'POST /v1/admin/bookings', key, body }, async () => ({
      status: 201,
      body: await this.bookings.create(t.restaurant, input, actorOf(u)),
    }));
    res.status(r.status);
    return r.body;
  }

  @Patch('bookings/:id')
  patch(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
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

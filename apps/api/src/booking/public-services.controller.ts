import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { serviceAvailabilityQuerySchema, sessionsQuerySchema, stayCalendarQuerySchema, stayQuerySchema, waitlistJoinSchema } from '@tanco/shared';
import { parse } from '../common/zod';
import { ServiceAvailabilityService } from './service-availability.service';
import { ServiceBookingService } from './service-booking.service';
import { callerOf, TenantResolver } from './tenant-resolver.service';
import { WaitlistService } from './waitlist.service';
import { AVAILABILITY_LIMIT, HOLD_LIMIT } from '../common/rate-limits';


/** Public universal endpoints (snake_case, design §6): service availability, hold summary, waitlist. */
@Controller('v1/public')
export class PublicServicesController {
  constructor(
    private readonly tenants: TenantResolver,
    private readonly availability: ServiceAvailabilityService,
    private readonly bookings: ServiceBookingService,
    private readonly waitlist: WaitlistService,
  ) {}

  @Get('services/:id/availability')
  @Throttle(AVAILABILITY_LIMIT)
  async slots(@Param('id') id: string, @Query() query: unknown, @Req() req: Request) {
    const q = parse(serviceAvailabilityQuerySchema, query);
    return this.availability.availability(await this.tenants.liveBySlug(q.tenant, callerOf(req)), id, q);
  }

  @Get('services/:id/sessions')
  @Throttle(AVAILABILITY_LIMIT)
  async sessions(@Param('id') id: string, @Query() query: unknown, @Req() req: Request) {
    const q = parse(sessionsQuerySchema, query);
    return this.availability.sessions(await this.tenants.liveBySlug(q.tenant, callerOf(req)), id, q);
  }

  @Get('services/:id/stay')
  @Throttle(AVAILABILITY_LIMIT)
  async stay(@Param('id') id: string, @Query() query: unknown, @Req() req: Request) {
    const q = parse(stayQuerySchema, query);
    return this.availability.stay(await this.tenants.liveBySlug(q.tenant, callerOf(req)), id, q);
  }

  @Get('services/:id/stay-calendar')
  @Throttle(AVAILABILITY_LIMIT)
  async stayCalendar(@Param('id') id: string, @Query() query: unknown, @Req() req: Request) {
    const q = parse(stayCalendarQuerySchema, query);
    return this.availability.stayCalendar(await this.tenants.liveBySlug(q.tenant, callerOf(req)), id, q);
  }

  @Get('booking-holds/:token')
  async hold(@Param('token') token: string, @Req() req: Request) {
    return this.bookings.holdSummary(await this.tenants.byHoldToken(token, callerOf(req)), token);
  }

  @Post('waitlist')
  @Throttle(HOLD_LIMIT)
  async join(@Body() body: unknown, @Req() req: Request) {
    const input = parse(waitlistJoinSchema, body);
    return this.waitlist.join(await this.tenants.liveBySlug(input.tenant, callerOf(req)), input);
  }

  @Get('waitlist/:token')
  async waitlistEntry(@Param('token') token: string, @Req() req: Request) {
    return this.waitlist.publicView(await this.tenants.byWaitlistToken(token, callerOf(req)), token);
  }

  @Post('waitlist/:token/cancel')
  @HttpCode(200)
  async leave(@Param('token') token: string, @Req() req: Request) {
    return this.waitlist.publicCancel(await this.tenants.byWaitlistToken(token, callerOf(req)), token);
  }
}

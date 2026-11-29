import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  blackoutSchema,
  bulkSessionsSchema,
  cancelSessionSchema,
  createResourceSchema,
  createServiceSchema,
  createSessionSchema,
  patchResourceSchema,
  patchServiceSchema,
  patchSessionSchema,
  ratesSchema,
  resourceHoursSchema,
  serviceLinksSchema,
  waitlistAdminQuerySchema,
} from '@tanco/shared';
import { parse } from '../common/zod';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { AdminCatalogService } from './admin-catalog.service';
import { AdminScheduleService } from './admin-schedule.service';
import { rangeQuerySchema, resourcesQuerySchema, servicesQuerySchema, sessionsAdminQuerySchema } from './schemas';
import { WaitlistService } from './waitlist.service';

const WRITE = ['OWNER', 'MANAGER'] as const;

/**
 * Staff API for universal booking (camelCase, design §7). Every member may read;
 * OWNER/MANAGER write. Every handler runs inside the tenant's RLS transaction.
 */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class AdminUniversalController {
  constructor(
    private readonly catalog: AdminCatalogService,
    private readonly schedule: AdminScheduleService,
    private readonly waitlist: WaitlistService,
  ) {}

  /* ---------- services ---------- */

  @Get('services')
  services(@Tenant() t: TenantContext, @Query() q: unknown) {
    return this.catalog.listServices(t.restaurantId, parse(servicesQuerySchema, q));
  }

  @Post('services')
  @Roles(...WRITE)
  createService(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.catalog.createService(t.restaurantId, parse(createServiceSchema, body), actorOf(u));
  }

  @Get('services/:id')
  service(@Tenant() t: TenantContext, @Param('id') id: string) {
    return this.catalog.getService(t.restaurantId, id);
  }

  @Patch('services/:id')
  @Roles(...WRITE)
  updateService(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.updateService(t.restaurantId, id, parse(patchServiceSchema, body), actorOf(u));
  }

  @Delete('services/:id')
  @Roles(...WRITE)
  deleteService(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.catalog.deactivateService(t.restaurantId, id, actorOf(u));
  }

  @Put('services/:id/resources')
  @Roles(...WRITE)
  serviceResources(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.setServiceResources(t.restaurantId, id, parse(serviceLinksSchema, body), actorOf(u));
  }

  @Get('services/:id/rates')
  rates(@Tenant() t: TenantContext, @Param('id') id: string, @Query() q: unknown) {
    return this.schedule.getRates(t.restaurantId, id, parse(rangeQuerySchema, q));
  }

  @Put('services/:id/rates')
  @Roles(...WRITE)
  putRates(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.schedule.putRates(t.restaurantId, id, parse(ratesSchema, body), actorOf(u));
  }

  /* ---------- resources ---------- */

  @Get('resources')
  resources(@Tenant() t: TenantContext, @Query() q: unknown) {
    return this.catalog.listResources(t.restaurantId, parse(resourcesQuerySchema, q));
  }

  @Post('resources')
  @Roles(...WRITE)
  createResource(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.catalog.createResource(t.restaurantId, parse(createResourceSchema, body), actorOf(u));
  }

  @Patch('resources/:id')
  @Roles(...WRITE)
  updateResource(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.updateResource(t.restaurantId, id, parse(patchResourceSchema, body), actorOf(u));
  }

  @Delete('resources/:id')
  @Roles(...WRITE)
  deleteResource(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.catalog.deactivateResource(t.restaurantId, id, actorOf(u));
  }

  @Put('resources/:id/hours')
  @Roles(...WRITE)
  resourceHours(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.setResourceHours(t.restaurantId, id, parse(resourceHoursSchema, body), actorOf(u));
  }

  /* ---------- blackouts ---------- */

  @Get('blackouts')
  blackouts(@Tenant() t: TenantContext, @Query() q: unknown) {
    return this.schedule.listBlackouts(t.restaurantId, t.restaurant.timeZone, parse(rangeQuerySchema, q));
  }

  @Post('blackouts')
  @Roles(...WRITE)
  createBlackout(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.schedule.createBlackout(t.restaurantId, parse(blackoutSchema, body), actorOf(u));
  }

  @Delete('blackouts/:id')
  @Roles(...WRITE)
  deleteBlackout(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.schedule.deleteBlackout(t.restaurantId, id, actorOf(u));
  }

  /* ---------- sessions ---------- */

  @Get('sessions')
  sessions(@Tenant() t: TenantContext, @Query() q: unknown) {
    return this.schedule.listSessions(t.restaurantId, t.restaurant.timeZone, parse(sessionsAdminQuerySchema, q));
  }

  @Post('sessions')
  @Roles(...WRITE)
  createSession(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.schedule.createSession(t.restaurantId, parse(createSessionSchema, body), actorOf(u));
  }

  @Post('sessions/bulk')
  @Roles(...WRITE)
  bulkSessions(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.schedule.bulkSessions(t.restaurantId, t.restaurant.timeZone, parse(bulkSessionsSchema, body), actorOf(u));
  }

  @Patch('sessions/:id')
  @Roles(...WRITE)
  patchSession(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.schedule.patchSession(t.restaurantId, id, parse(patchSessionSchema, body), actorOf(u));
  }

  @Post('sessions/:id/cancel')
  @HttpCode(200)
  @Roles(...WRITE)
  cancelSession(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.schedule.cancelSession(t.restaurantId, id, parse(cancelSessionSchema, body).reason, actorOf(u));
  }

  /* ---------- waitlist (every member: offering and cancelling are front-desk work) ---------- */

  @Get('waitlist')
  waitlistList(@Tenant() t: TenantContext, @Query() q: unknown) {
    return this.waitlist.list(t.restaurant, parse(waitlistAdminQuerySchema, q));
  }

  @Post('waitlist/:id/offer')
  @HttpCode(200)
  offer(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.waitlist.offer(t.restaurant, id, actorOf(u));
  }

  @Post('waitlist/:id/cancel')
  @HttpCode(200)
  cancelEntry(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.waitlist.adminCancel(t.restaurant, id, actorOf(u));
  }
}

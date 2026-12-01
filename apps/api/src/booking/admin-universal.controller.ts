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
import { actorOf, CurrentUser, Roles, CurrentTenant } from '../auth/decorators';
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
  services(@CurrentTenant() t: TenantContext, @Query() q: unknown) {
    return this.catalog.listServices(t.tenantId, parse(servicesQuerySchema, q));
  }

  @Post('services')
  @Roles(...WRITE)
  createService(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.catalog.createService(t.tenantId, parse(createServiceSchema, body), actorOf(u));
  }

  @Get('services/:id')
  service(@CurrentTenant() t: TenantContext, @Param('id') id: string) {
    return this.catalog.getService(t.tenantId, id);
  }

  @Patch('services/:id')
  @Roles(...WRITE)
  updateService(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.updateService(t.tenantId, id, parse(patchServiceSchema, body), actorOf(u));
  }

  @Delete('services/:id')
  @Roles(...WRITE)
  deleteService(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.catalog.deactivateService(t.tenantId, id, actorOf(u));
  }

  @Put('services/:id/resources')
  @Roles(...WRITE)
  serviceResources(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.setServiceResources(t.tenantId, id, parse(serviceLinksSchema, body), actorOf(u));
  }

  @Get('services/:id/rates')
  rates(@CurrentTenant() t: TenantContext, @Param('id') id: string, @Query() q: unknown) {
    return this.schedule.getRates(t.tenantId, id, parse(rangeQuerySchema, q));
  }

  @Put('services/:id/rates')
  @Roles(...WRITE)
  putRates(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.schedule.putRates(t.tenantId, id, parse(ratesSchema, body), actorOf(u));
  }

  /* ---------- resources ---------- */

  @Get('resources')
  resources(@CurrentTenant() t: TenantContext, @Query() q: unknown) {
    return this.catalog.listResources(t.tenantId, parse(resourcesQuerySchema, q));
  }

  @Post('resources')
  @Roles(...WRITE)
  createResource(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.catalog.createResource(t.tenantId, parse(createResourceSchema, body), actorOf(u));
  }

  @Patch('resources/:id')
  @Roles(...WRITE)
  updateResource(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.updateResource(t.tenantId, id, parse(patchResourceSchema, body), actorOf(u));
  }

  @Delete('resources/:id')
  @Roles(...WRITE)
  deleteResource(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.catalog.deactivateResource(t.tenantId, id, actorOf(u));
  }

  @Put('resources/:id/hours')
  @Roles(...WRITE)
  resourceHours(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.catalog.setResourceHours(t.tenantId, id, parse(resourceHoursSchema, body), actorOf(u));
  }

  /* ---------- blackouts ---------- */

  @Get('blackouts')
  blackouts(@CurrentTenant() t: TenantContext, @Query() q: unknown) {
    return this.schedule.listBlackouts(t.tenantId, t.tenant.timeZone, parse(rangeQuerySchema, q));
  }

  @Post('blackouts')
  @Roles(...WRITE)
  createBlackout(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.schedule.createBlackout(t.tenantId, parse(blackoutSchema, body), actorOf(u));
  }

  @Delete('blackouts/:id')
  @Roles(...WRITE)
  deleteBlackout(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.schedule.deleteBlackout(t.tenantId, id, actorOf(u));
  }

  /* ---------- sessions ---------- */

  @Get('sessions')
  sessions(@CurrentTenant() t: TenantContext, @Query() q: unknown) {
    return this.schedule.listSessions(t.tenantId, t.tenant.timeZone, parse(sessionsAdminQuerySchema, q));
  }

  @Post('sessions')
  @Roles(...WRITE)
  createSession(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.schedule.createSession(t.tenantId, parse(createSessionSchema, body), actorOf(u));
  }

  @Post('sessions/bulk')
  @Roles(...WRITE)
  bulkSessions(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.schedule.bulkSessions(t.tenantId, t.tenant.timeZone, parse(bulkSessionsSchema, body), actorOf(u));
  }

  @Patch('sessions/:id')
  @Roles(...WRITE)
  patchSession(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.schedule.patchSession(t.tenantId, id, parse(patchSessionSchema, body), actorOf(u));
  }

  @Post('sessions/:id/cancel')
  @HttpCode(200)
  @Roles(...WRITE)
  cancelSession(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.schedule.cancelSession(t.tenantId, id, parse(cancelSessionSchema, body).reason, actorOf(u));
  }

  /* ---------- waitlist (every member: offering and cancelling are front-desk work) ---------- */

  @Get('waitlist')
  waitlistList(@CurrentTenant() t: TenantContext, @Query() q: unknown) {
    return this.waitlist.list(t.tenant, parse(waitlistAdminQuerySchema, q));
  }

  @Post('waitlist/:id/offer')
  @HttpCode(200)
  offer(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.waitlist.offer(t.tenant, id, actorOf(u));
  }

  @Post('waitlist/:id/cancel')
  @HttpCode(200)
  cancelEntry(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.waitlist.adminCancel(t.tenant, id, actorOf(u));
  }
}

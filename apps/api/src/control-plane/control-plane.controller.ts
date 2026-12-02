import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  extendSubscriptionSchema,
  platformActivityQuerySchema,
  platformNoteSchema,
  platformRangeSchema,
  platformStaffCreateSchema,
  platformStaffUpdateSchema,
  previewRemindersSchema,
  sendRemindersSchema,
  subscriptionReasonSchema,
} from '@tanco/shared';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/guards';
import { CurrentUser } from '../auth/decorators';
import type { AuthUser } from '../auth/types';
import { parse } from '../common/zod';
import { ControlPlaneService, PlatformAdminGuard, RequirePlatform, suspendSchema, tenantsQuerySchema } from './control-plane.service';
import { PlatformStaffService } from './staff.service';
import { PlatformAdminService } from './admin.service';
import { RemindersService } from './reminders.service';

/**
 * /v1/platform — Tanco staff only (platform access + MFA), each route gated by one privilege:
 * tenants.view, tenants.suspend, tenants.support, staff.manage, activity.view, billing.manage, reports.view.
 * Not part of the tenant API.
 */
@Controller('v1/platform')
@UseGuards(AuthGuard, PlatformAdminGuard)
export class ControlPlaneController {
  constructor(
    private readonly svc: ControlPlaneService,
    private readonly staff: PlatformStaffService,
    private readonly admin: PlatformAdminService,
    private readonly reminders: RemindersService,
  ) {}

  private csv(res: Response, name: string, body: string) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    return body;
  }

  @Get('overview')
  @RequirePlatform('tenants.view')
  overview() {
    return this.svc.overview();
  }

  @Get('tenants')
  @RequirePlatform('tenants.view')
  list(@Query() query: unknown) {
    return this.svc.list(parse(tenantsQuerySchema, query));
  }

  @Get('tenants/:id')
  @RequirePlatform('tenants.view')
  detail(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  /** Stops everything public (catalog, availability, bookings, manage links → 403 TENANT_DISABLED). Staff can still sign in. */
  @Post('tenants/:id/suspend')
  @HttpCode(200)
  @RequirePlatform('tenants.suspend')
  suspend(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.svc.suspend(id, user.id, parse(suspendSchema, body).reason);
  }

  @Post('tenants/:id/reactivate')
  @HttpCode(200)
  @RequirePlatform('tenants.suspend')
  reactivate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.reactivate(id, user.id);
  }

  /* ---------- Helping a business ---------- */

  /**
   * Reset the password of one of the business's owners or managers. A temporary password is emailed to them only;
   * their sessions are signed out and they choose a new password at the next sign-in.
   */
  @Post('tenants/:id/members/:userId/reset-password')
  @HttpCode(200)
  @RequirePlatform('tenants.support')
  async resetPassword(@Param('id') id: string, @Param('userId') userId: string, @CurrentUser() user: AuthUser) {
    return this.admin.resetMemberPassword(user, id, userId);
  }

  /** Internal note about the business (Tanco staff only; never shown to the business). */
  @Post('tenants/:id/notes')
  @RequirePlatform('tenants.support')
  addNote(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.admin.addNote(user.id, id, parse(platformNoteSchema, body).body);
  }

  /** Free days on the running plan (no charge). */
  @Post('tenants/:id/subscription/extend')
  @HttpCode(200)
  @RequirePlatform('billing.manage')
  extend(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { days, reason } = parse(extendSubscriptionSchema, body);
    return this.admin.extend(user.id, id, days, reason);
  }

  /** End the plan at the end of the paid period (nothing more is charged). */
  @Post('tenants/:id/subscription/cancel')
  @HttpCode(200)
  @RequirePlatform('billing.manage')
  cancelPlan(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.admin.setCancel(user.id, id, true, parse(subscriptionReasonSchema, body).reason);
  }

  @Post('tenants/:id/subscription/resume')
  @HttpCode(200)
  @RequirePlatform('billing.manage')
  resumePlan(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.admin.setCancel(user.id, id, false, parse(subscriptionReasonSchema, body).reason);
  }

  /**
   * Email payment reminders to the owners of one or many businesses. The reminder is chosen from each business's
   * plan: finish paying to go live, renewal coming up, plan ending, or plan ended. Businesses reminded in the last
   * 24 hours are skipped unless `force` is set.
   */
  @Post('billing/reminders')
  @HttpCode(200)
  @RequirePlatform('billing.manage')
  sendReminders(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { tenantIds, force, templates } = parse(sendRemindersSchema, body);
    return this.reminders.send(tenantIds, user.id, { force, templates });
  }

  /**
   * The reminders these businesses would get, grouped by kind, with the standard (editable) message, its
   * placeholders and an example filled in for one business. Nothing is sent.
   */
  @Post('billing/reminders/preview')
  @HttpCode(200)
  @RequirePlatform('billing.manage')
  previewReminders(@Body() body: unknown) {
    return this.reminders.preview(parse(previewRemindersSchema, body).tenantIds);
  }

  /* ---------- Reports and exports ---------- */

  @Get('reports')
  @RequirePlatform('reports.view')
  reports(@Query() query: unknown) {
    return this.admin.reports(parse(platformRangeSchema, query));
  }

  /** Every business with its plan (CSV). Business data and counts only: no customer details. */
  @Get('exports/businesses.csv')
  @RequirePlatform('reports.view')
  async exportBusinesses(@Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    return this.csv(res, `tanco-businesses-${new Date().toISOString().slice(0, 10)}.csv`, await this.admin.exportBusinesses(parse(platformRangeSchema, query)));
  }

  /** Paid bills in a date range (CSV). */
  @Get('exports/bills.csv')
  @RequirePlatform('reports.view')
  async exportBills(@Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    const q = parse(platformRangeSchema, query);
    return this.csv(res, `tanco-bills-${q.from ?? 'start'}-to-${q.to ?? 'today'}.csv`, await this.admin.exportInvoices(q));
  }

  /** Platform activity log in a date range (CSV). */
  @Get('exports/activity.csv')
  @RequirePlatform('activity.view')
  async exportActivity(@Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    const q = parse(platformRangeSchema, query);
    return this.csv(res, `tanco-activity-${q.from ?? 'start'}-to-${q.to ?? 'today'}.csv`, await this.admin.exportActivity(q));
  }

  /* ---------- Tanco staff ---------- */

  @Get('staff')
  @RequirePlatform('staff.manage')
  staffList(@CurrentUser() user: AuthUser) {
    return this.staff.list(user.id);
  }

  /** New people get a temporary password by email (changed at first sign-in); two-step sign-in is always on. */
  @Post('staff')
  @RequirePlatform('staff.manage')
  staffCreate(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.staff.create(user, parse(platformStaffCreateSchema, body));
  }

  @Patch('staff/:id')
  @RequirePlatform('staff.manage')
  staffUpdate(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.staff.update(user.id, id, parse(platformStaffUpdateSchema, body));
  }

  /** Removes platform access only; the person keeps any business memberships. */
  @Delete('staff/:id')
  @HttpCode(204)
  @RequirePlatform('staff.manage')
  async staffRemove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.staff.remove(user.id, id);
  }

  @Get('activity')
  @RequirePlatform('activity.view')
  activity(@Query() query: unknown) {
    return this.staff.activity(parse(platformActivityQuerySchema, query));
  }
}

@Module({
  imports: [AuthModule],
  controllers: [ControlPlaneController],
  providers: [ControlPlaneService, PlatformAdminGuard, PlatformStaffService, PlatformAdminService, RemindersService],
})
export class ControlPlaneModule {}

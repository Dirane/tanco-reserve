import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { platformActivityQuerySchema, platformStaffCreateSchema, platformStaffUpdateSchema } from '@tanco/shared';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/guards';
import { CurrentUser } from '../auth/decorators';
import type { AuthUser } from '../auth/types';
import { parse } from '../common/zod';
import { ControlPlaneService, PlatformAdminGuard, RequirePlatform, suspendSchema, tenantsQuerySchema } from './control-plane.service';
import { PlatformStaffService } from './staff.service';

/**
 * /v1/platform — Tanco staff only (platform access + MFA), each route gated by one privilege:
 * tenants.view, tenants.suspend, staff.manage, activity.view, billing.manage. Not part of the tenant API.
 */
@Controller('v1/platform')
@UseGuards(AuthGuard, PlatformAdminGuard)
export class ControlPlaneController {
  constructor(
    private readonly svc: ControlPlaneService,
    private readonly staff: PlatformStaffService,
  ) {}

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
  providers: [ControlPlaneService, PlatformAdminGuard, PlatformStaffService],
})
export class ControlPlaneModule {}

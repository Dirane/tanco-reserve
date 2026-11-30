import { Body, Controller, Get, HttpCode, Module, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/guards';
import { CurrentUser } from '../auth/decorators';
import type { AuthUser } from '../auth/types';
import { parse } from '../common/zod';
import { ControlPlaneService, PlatformAdminGuard, suspendSchema, tenantsQuerySchema } from './control-plane.service';

/** /v1/platform — Tanco operators only (platform admin + MFA). Not part of the tenant API. */
@Controller('v1/platform')
@UseGuards(AuthGuard, PlatformAdminGuard)
export class ControlPlaneController {
  constructor(private readonly svc: ControlPlaneService) {}

  @Get('overview')
  overview() {
    return this.svc.overview();
  }

  @Get('tenants')
  list(@Query() query: unknown) {
    return this.svc.list(parse(tenantsQuerySchema, query));
  }

  @Get('tenants/:id')
  detail(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  /** Stops everything public (catalog, availability, bookings, manage links → 403 TENANT_DISABLED). Staff can still sign in. */
  @Post('tenants/:id/suspend')
  @HttpCode(200)
  suspend(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.svc.suspend(id, user.id, parse(suspendSchema, body).reason);
  }

  @Post('tenants/:id/reactivate')
  @HttpCode(200)
  reactivate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.reactivate(id, user.id);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [ControlPlaneController],
  providers: [ControlPlaneService, PlatformAdminGuard],
})
export class ControlPlaneModule {}

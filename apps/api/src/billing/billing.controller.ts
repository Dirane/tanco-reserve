import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  choosePlanSchema,
  planCreateSchema,
  planUpdateSchema,
  promoCodeSchema,
  promotionCreateSchema,
  promotionUpdateSchema,
  publicPlansQuerySchema,
  subscriptionsQuerySchema,
} from '@tanco/shared';
import { z } from 'zod';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentTenant, CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { parse } from '../common/zod';
import { PlatformAdminGuard, RequirePlatform } from '../control-plane/control-plane.service';
import { BillingService } from './billing.service';

const applyPromoSchema = z.object({ code: promoCodeSchema.shape.code });

/** Public price list for the website (no sign-in; no business data). */
@Controller('v1/billing')
export class PublicBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  plans(@Query() query: unknown) {
    return this.billing.publicPlans(parse(publicPlansQuerySchema, query).industry);
  }
}

/** The business's own plan and bills. Owners only. */
@Controller('v1/admin/billing')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
@Roles('OWNER')
export class BusinessBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  overview(@CurrentTenant() t: TenantContext) {
    return this.billing.overview(t.tenantId);
  }

  /** Start a plan, switch plan, or come back after cancelling. A plan change applies now; the new price starts with the next bill. */
  @Post('subscription')
  @HttpCode(200)
  choose(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.billing.choose(t.tenantId, actorOf(u), parse(choosePlanSchema, body));
  }

  /** Check a promotion code against a plan without using it. */
  @Post('promo-preview')
  @HttpCode(200)
  previewPromo(@CurrentTenant() t: TenantContext, @Body() body: unknown) {
    const { code, planId } = parse(promoCodeSchema, body);
    return this.billing.previewPromo(t.tenantId, code, planId);
  }

  @Post('promo')
  @HttpCode(200)
  applyPromo(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.billing.applyPromo(t.tenantId, actorOf(u), parse(applyPromoSchema, body).code);
  }

  /** Stops renewal at the end of the paid period (nothing more is charged). */
  @Post('cancel')
  @HttpCode(200)
  cancel(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser) {
    return this.billing.setCancel(t.tenantId, actorOf(u), true);
  }

  @Post('resume')
  @HttpCode(200)
  resume(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser) {
    return this.billing.setCancel(t.tenantId, actorOf(u), false);
  }
}

/** Plans, prices and promotions (Tanco staff with billing.manage). */
@Controller('v1/platform/billing')
@UseGuards(AuthGuard, PlatformAdminGuard)
@RequirePlatform('billing.manage')
export class PlatformBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  overview() {
    return this.billing.platformOverview();
  }

  @Get('subscriptions')
  subscriptions(@Query() query: unknown) {
    return this.billing.subscriptions(parse(subscriptionsQuerySchema, query));
  }

  @Post('plans')
  createPlan(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.billing.createPlan(u.id, parse(planCreateSchema, body));
  }

  /** Current subscribers keep the price they signed up at; a new price applies to new choices. */
  @Patch('plans/:id')
  updatePlan(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.billing.updatePlan(u.id, id, parse(planUpdateSchema, body));
  }

  /** Only for plans nobody has used; otherwise hide the plan (active: false). */
  @Delete('plans/:id')
  @HttpCode(204)
  async deletePlan(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.billing.deletePlan(u.id, id);
  }

  @Post('promotions')
  createPromotion(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.billing.createPromotion(u.id, parse(promotionCreateSchema, body));
  }

  @Patch('promotions/:id')
  updatePromotion(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.billing.updatePromotion(u.id, id, parse(promotionUpdateSchema, body));
  }
}

@Module({
  imports: [AuthModule],
  controllers: [PublicBillingController, BusinessBillingController, PlatformBillingController],
  // BillingService comes from AuthModule (signup starts the chosen plan).
  providers: [PlatformAdminGuard],
})
export class BillingModule {}

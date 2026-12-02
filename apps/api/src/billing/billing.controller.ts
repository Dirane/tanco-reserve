import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  billingTermsSchema,
  checkoutSchema,
  choosePlanSchema,
  planCreateSchema,
  planUpdateSchema,
  promoCodeSchema,
  promotionCreateSchema,
  promotionUpdateSchema,
  publicPlansQuerySchema,
  platformSubscriptionsQuerySchema,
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
/** Where the hosted checkout sends the owner back (fixed paths on our own site, never a URL from the client). */
const startCheckoutSchema = checkoutSchema.extend({ returnTo: z.enum(['setup', 'billing']).default('billing') });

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

  /** The price for a plan and billing period (and code): exactly what the checkout will charge. */
  @Post('quote')
  @HttpCode(200)
  quote(@CurrentTenant() t: TenantContext, @Body() body: unknown) {
    return this.billing.quote(t.tenantId, parse(checkoutSchema, body));
  }

  /**
   * Pay for a plan and billing period: returns the payment provider's hosted checkout URL. The plan starts when the
   * provider's signed webhook confirms the payment. Amounts are worked out here from the plan, period and code.
   */
  @Post('checkout')
  @HttpCode(201)
  startCheckout(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.billing.startCheckout({ id: t.tenantId, name: t.tenant.name }, u.id, parse(startCheckoutSchema, body));
  }

  @Get('checkouts/:id')
  checkout(@CurrentTenant() t: TenantContext, @Param('id') id: string) {
    return this.billing.checkout(t.tenantId, id);
  }

  /** Switch plan (or keep a plan you were cancelling). Applies now; the new price starts with the next renewal. */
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
    return this.billing.subscriptions(parse(platformSubscriptionsQuerySchema, query));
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

  /** The billing periods on offer and their discounts (the full list). */
  @Put('terms')
  setTerms(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.billing.setTerms(u.id, parse(billingTermsSchema, body).terms);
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

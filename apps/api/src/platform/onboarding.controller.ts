import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { industrySetupSchema, industryTemplate, industryTemplateSummaries } from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { AllocationService } from '../core/allocation.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { applyIndustryTemplate } from './template-setup';

/** Onboarding (spec §3 step 2): industry templates and applying one to a DRAFT tenant. */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class OnboardingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly allocations: AllocationService,
  ) {}

  @Get('industry-templates')
  templates() {
    return { items: industryTemplateSummaries() };
  }

  /**
   * Seed hours, resources, services (+links), 28 days of sessions and weekend rates from a template.
   * Only for a DRAFT tenant that has no services yet; one transaction; audited.
   * Restaurants only record the industry: tables come from POST /v1/admin/setup/auto-populate.
   */
  @Post('setup/industry')
  @HttpCode(200)
  @Roles('OWNER', 'MANAGER')
  setup(@Tenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { template: key } = parse(industrySetupSchema, body);
    const tpl = industryTemplate(key);
    const rid = t.restaurantId;
    return this.prisma.tenantTx(
      rid,
      async (tx) => {
        // Lock the tenant row so two concurrent setups cannot both pass the "no services" check.
        await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${rid} FOR UPDATE`;
        const r = await tx.restaurant.findUniqueOrThrow({ where: { id: rid } });
        if (r.status !== 'DRAFT') throw Errors.policy('Templates can only be applied before the business goes live', { status: r.status });
        const existing = await tx.service.count({ where: { restaurantId: rid } });
        if (existing > 0) throw Errors.policy('This business already has services; edit them instead of applying a template', { services: existing });

        if (tpl.tableTemplate) {
          await tx.restaurant.update({ where: { id: rid }, data: { industry: tpl.industry } });
          await this.audit.record(tx, rid, actorOf(user), 'setup.industry', 'Restaurant', rid, { industry: r.industry }, { industry: tpl.industry, template: tpl.tableTemplate });
          return {
            industry: tpl.industry,
            templateVersion: r.templateVersion,
            tableTemplate: tpl.tableTemplate,
            next: 'POST /v1/admin/setup/auto-populate',
            businessHours: 0,
            resources: [],
            services: [],
            links: 0,
            sessions: 0,
            rateOverrides: 0,
          };
        }

        const rules = await tx.bookingRules.findUnique({ where: { restaurantId: rid }, select: { currency: true } });
        const result = await applyIndustryTemplate(tx, this.allocations, { restaurantId: rid, timeZone: r.timeZone, currency: rules?.currency ?? 'USD', template: tpl });
        await this.audit.record(tx, rid, actorOf(user), 'setup.industry', 'Restaurant', rid, { industry: r.industry, templateVersion: r.templateVersion }, {
          industry: result.industry,
          templateVersion: result.templateVersion,
          resources: result.resources.length,
          services: result.services.length,
          sessions: result.sessions,
          rateOverrides: result.rateOverrides,
        });
        return { ...result, tableTemplate: null, next: 'POST /v1/admin/restaurant/go-live' };
      },
      { timeout: 60_000 },
    );
  }
}

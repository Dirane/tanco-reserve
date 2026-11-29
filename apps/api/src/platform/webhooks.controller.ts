import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createWebhookEndpointSchema, patchWebhookEndpointSchema } from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { encrypt, randomToken } from '../common/crypto';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { assertSafeWebhookUrl, newWebhookSecret, WebhookTargetError } from './webhook-security';
import { deliveryView, endpointView, SUBSCRIBABLE_EVENTS, webhookBody } from './webhook-events';
import { deliveriesQuerySchema } from './schemas';

const MAX_ENDPOINTS = 20;

async function safeUrl(url: string) {
  try {
    return (await assertSafeWebhookUrl(url)).toString();
  } catch (e) {
    if (e instanceof WebhookTargetError) throw Errors.policy(`Webhook URL refused: ${e.message}`, { field: 'url' });
    throw e;
  }
}

/**
 * Outbound webhook endpoints (spec §16, docs/universal-design.md §8). OWNER/MANAGER.
 * The signing secret is returned only by create and rotate-secret; it is stored AES-GCM encrypted.
 * Test events and replays only write rows; the worker picks up due deliveries every relay tick.
 */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
@Roles('OWNER', 'MANAGER')
export class WebhooksController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async endpoint(tx: Tx, rid: string, id: string) {
    const e = await tx.webhookEndpoint.findFirst({ where: { id, restaurantId: rid } });
    if (!e) throw Errors.notFound('Webhook endpoint');
    return e;
  }

  @Get('webhook-event-types')
  eventTypes() {
    return { items: ['*', ...SUBSCRIBABLE_EVENTS] };
  }

  @Get('webhook-endpoints')
  list(@Tenant() t: TenantContext) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const rows = await tx.webhookEndpoint.findMany({ where: { restaurantId: t.restaurantId }, orderBy: { createdAt: 'asc' } });
      const stats = rows.length
        ? await tx.webhookDelivery.groupBy({ by: ['endpointId', 'status'], where: { endpointId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
        : [];
      return {
        items: rows.map((e) => ({
          ...endpointView(e),
          deliveries: Object.fromEntries(stats.filter((s) => s.endpointId === e.id).map((s) => [s.status, s._count._all])),
        })),
      };
    });
  }

  @Post('webhook-endpoints')
  async create(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(createWebhookEndpointSchema, body);
    const url = await safeUrl(input.url);
    const secret = newWebhookSecret();
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      if ((await tx.webhookEndpoint.count({ where: { restaurantId: t.restaurantId } })) >= MAX_ENDPOINTS)
        throw Errors.policy(`At most ${MAX_ENDPOINTS} webhook endpoints per business`);
      const e = await tx.webhookEndpoint.create({
        data: { restaurantId: t.restaurantId, url, description: input.description ?? null, events: [...new Set(input.events)], secretEnc: encrypt(secret) },
      });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'webhook_endpoint.created', 'WebhookEndpoint', e.id, undefined, endpointView(e));
      return { ...endpointView(e), secret };
    });
  }

  @Get('webhook-endpoints/:id')
  get(@Tenant() t: TenantContext, @Param('id') id: string) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => endpointView(await this.endpoint(tx, t.restaurantId, id)));
  }

  @Patch('webhook-endpoints/:id')
  async patch(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(patchWebhookEndpointSchema, body);
    const url = input.url ? await safeUrl(input.url) : undefined;
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const before = await this.endpoint(tx, t.restaurantId, id);
      const after = await tx.webhookEndpoint.update({
        where: { id },
        data: {
          ...(url ? { url } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.events ? { events: [...new Set(input.events)] } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
      });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'webhook_endpoint.updated', 'WebhookEndpoint', id, endpointView(before), endpointView(after));
      return endpointView(after);
    });
  }

  @Delete('webhook-endpoints/:id')
  @HttpCode(204)
  remove(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const e = await this.endpoint(tx, t.restaurantId, id);
      await tx.webhookEndpoint.delete({ where: { id } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'webhook_endpoint.deleted', 'WebhookEndpoint', id, endpointView(e), undefined);
    });
  }

  @Post('webhook-endpoints/:id/rotate-secret')
  @HttpCode(200)
  rotate(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    const secret = newWebhookSecret();
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      await this.endpoint(tx, t.restaurantId, id);
      const e = await tx.webhookEndpoint.update({ where: { id }, data: { secretEnc: encrypt(secret) } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'webhook_endpoint.secret_rotated', 'WebhookEndpoint', id, undefined, { rotatedAt: new Date().toISOString() });
      return { ...endpointView(e), secret };
    });
  }

  /** Queue a webhook.test.v1 delivery to this endpoint (sent by the worker within seconds). */
  @Post('webhook-endpoints/:id/test')
  @HttpCode(202)
  test(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const e = await this.endpoint(tx, t.restaurantId, id);
      const eventId = `evt_test_${randomToken(12)}`;
      const now = new Date();
      const body = webhookBody({
        id: eventId,
        type: 'webhook.test.v1',
        restaurantId: t.restaurantId,
        createdAt: now,
        payload: { message: 'Test event from Tanco Reserve', endpointId: e.id },
      });
      const d = await tx.webhookDelivery.create({
        data: { restaurantId: t.restaurantId, endpointId: e.id, eventId, eventType: 'webhook.test.v1', payload: body as unknown as Prisma.InputJsonValue, status: 'PENDING', nextAttemptAt: now },
      });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'webhook_endpoint.tested', 'WebhookEndpoint', e.id, undefined, { deliveryId: d.id });
      return deliveryView(d, { payload: true });
    });
  }

  /** Newest first, cursor = last item id of the previous page. */
  @Get('webhook-endpoints/:id/deliveries')
  deliveries(@Tenant() t: TenantContext, @Param('id') id: string, @Query() query: unknown) {
    const q = parse(deliveriesQuerySchema, query);
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      await this.endpoint(tx, t.restaurantId, id);
      const where = { restaurantId: t.restaurantId, endpointId: id, ...(q.status ? { status: q.status } : {}) };
      if (q.cursor && !(await tx.webhookDelivery.findFirst({ where: { ...where, id: q.cursor }, select: { id: true } })))
        throw Errors.validation([{ path: 'cursor', message: 'Unknown cursor' }]);
      const rows = await tx.webhookDelivery.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = rows.slice(0, q.limit);
      return { items: page.map((d) => deliveryView(d)), nextCursor: rows.length > q.limit ? page[page.length - 1]!.id : null };
    });
  }

  @Get('webhook-deliveries/:id')
  delivery(@Tenant() t: TenantContext, @Param('id') id: string) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const d = await tx.webhookDelivery.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!d) throw Errors.notFound('Webhook delivery');
      return deliveryView(d, { payload: true });
    });
  }

  /** Send the same event (same id and body) again: resets attempts and makes it due now. */
  @Post('webhook-deliveries/:id/replay')
  @HttpCode(202)
  replay(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const d = await tx.webhookDelivery.findFirst({ where: { id, restaurantId: t.restaurantId }, include: { endpoint: true } });
      if (!d) throw Errors.notFound('Webhook delivery');
      if (!d.endpoint.active) throw Errors.policy('Enable the endpoint before replaying deliveries');
      const after = await tx.webhookDelivery.update({
        where: { id },
        data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lastError: null, lastStatusCode: null, deliveredAt: null },
      });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'webhook_delivery.replayed', 'WebhookDelivery', id, { status: d.status, attempts: d.attempts }, { status: 'PENDING' });
      return deliveryView(after);
    });
  }
}

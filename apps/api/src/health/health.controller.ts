import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';
import { env } from '../config/env';

@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Liveness: the process is up. */
  @Get('health')
  health() {
    return { status: 'ok', service: 'tanco-reserve-api', time: new Date().toISOString() };
  }

  /** Readiness: dependencies reachable. Also reports which integrations are simulated. */
  @Get('ready')
  async ready() {
    await this.prisma.system.$queryRaw`SELECT 1`;
    const e = env();
    return {
      status: 'ready',
      database: 'ok',
      integrations: {
        auth: e.AUTH_MODE,
        payment: e.PAYMENT_MODE,
        email: e.EMAIL_MODE,
        sms: e.SMS_MODE,
        calendar: e.CALENDAR_MODE,
        passwordBreachCheck: e.PASSWORD_BREACH_CHECK,
      },
    };
  }
}

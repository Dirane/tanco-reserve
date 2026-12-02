import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { CoreModule } from './core/core.module';
import { DbModule } from './db/db.module';
import { HealthController } from './health/health.controller';
import { DocsController } from './docs/docs.controller';
import { IntegrationsModule } from './integrations/integrations.module';
import { PublicModule } from './public/public.module';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { DevModule } from './dev/dev.module';
import { PaymentsModule } from './payments/payments.module';
import { BookingModule } from './booking/booking.module';
import { PlatformModule } from './platform/platform.module';
import { ControlPlaneModule } from './control-plane/control-plane.controller';
import { BillingModule } from './billing/billing.controller';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: process.env.NODE_ENV === 'test' ? 100_000 : 300 }],
    }),
    DbModule,
    CoreModule,
    IntegrationsModule,
    AuthModule,
    PublicModule,
    PaymentsModule,
    BookingModule,
    AdminModule,
    DevModule,
    PlatformModule,
    ControlPlaneModule,
    BillingModule,
  ],
  controllers: [HealthController, DocsController],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}

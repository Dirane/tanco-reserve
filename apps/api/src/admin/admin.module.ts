import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IdempotencyService } from '../common/idempotency';
import { BookingsController } from './bookings.controller';
import { AdminBookingsService } from './bookings.service';
import { ConfigController } from './config.controller';
import { GoogleCallbackController, TenantController } from './tenant.controller';
import { StaffController } from './staff.controller';

/**
 * Staff dashboard API (/v1/admin/*). Every controller runs AuthGuard -> TenantGuard -> RolesGuard,
 * and every handler does its DB work inside prisma.tenantTx(req.tenant.tenantId).
 */
@Module({
  imports: [AuthModule],
  controllers: [TenantController, GoogleCallbackController, ConfigController, BookingsController, StaffController],
  providers: [AdminBookingsService, IdempotencyService],
})
export class AdminModule {}

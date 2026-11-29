import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OnboardingController } from './onboarding.controller';
import { PrivacyController } from './privacy.controller';
import { WebhooksController } from './webhooks.controller';

/**
 * Platform features (docs/modules/12-platform-and-security.md): industry templates + onboarding setup,
 * outbound webhook endpoints, GDPR export/erase. Signup, password change and lockout live in AuthModule;
 * delivery of webhooks lives in the worker (worker/webhook-delivery.service.ts).
 */
@Module({
  imports: [AuthModule],
  controllers: [OnboardingController, WebhooksController, PrivacyController],
})
export class PlatformModule {}

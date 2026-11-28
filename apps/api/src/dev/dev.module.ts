import { Module } from '@nestjs/common';
import { DevInboxController } from './dev-inbox.controller';

/**
 * Dev / simulation API (docs/api-contract.md "Dev / simulation API"): Dev Inbox and status.
 * Every route 404s in production or when the matching integration is live.
 * The simulated checkout routes (/v1/dev/sim/checkout/*) belong to the payments module.
 */
@Module({ controllers: [DevInboxController] })
export class DevModule {}

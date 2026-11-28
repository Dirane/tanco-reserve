import { Module } from '@nestjs/common';
import { env } from '../config/env';
import { AUTH_PROVIDER, OidcAuthProvider, SimulatedAuthProvider } from './auth-provider';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard, RolesGuard, TenantGuard } from './guards';

/**
 * Staff authentication and tenancy. AUTH_MODE picks the provider (simulated | oidc).
 * Exports the guards so other modules can use @UseGuards(AuthGuard, TenantGuard, RolesGuard).
 */
@Module({
  controllers: [AuthController],
  providers: [
    { provide: AUTH_PROVIDER, useFactory: () => (env().AUTH_MODE === 'oidc' ? new OidcAuthProvider() : new SimulatedAuthProvider()) },
    AuthService,
    AuthGuard,
    TenantGuard,
    RolesGuard,
  ],
  exports: [AUTH_PROVIDER, AuthService, AuthGuard, TenantGuard, RolesGuard],
})
export class AuthModule {}

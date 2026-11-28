import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { loginSchema, mfaVerifySchema } from '@tanco/shared';
import { parse } from '../common/zod';
import { AuthService } from './auth.service';
import { AuthGuard } from './guards';
import { CurrentUser } from './decorators';
import type { AuthUser } from './types';

/** Brute-force protection: 10 attempts per minute per IP (relaxed under test). */
const LOGIN_LIMIT = process.env.NODE_ENV === 'test' ? 10_000 : 10;

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: LOGIN_LIMIT, ttl: 60_000 } })
  login(@Body() body: unknown) {
    const { email, password } = parse(loginSchema, body);
    return this.auth.login(email, password);
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: LOGIN_LIMIT, ttl: 60_000 } })
  verify(@Body() body: unknown) {
    const { challengeId, code } = parse(mfaVerifySchema, body);
    return this.auth.verifyMfa(challengeId, code);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUser() user: AuthUser) {
    return { user, memberships: await this.auth.memberships(user.id) };
  }

  /** Tokens are stateless; the client drops it. Kept for API symmetry and future revocation. */
  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  logout() {
    return;
  }
}

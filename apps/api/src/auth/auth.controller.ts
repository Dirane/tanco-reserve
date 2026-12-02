import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { accountUpdateSchema, loginSchema, mfaVerifySchema, passwordChangeSchema, signupSchema } from '@tanco/shared';
import { parse } from '../common/zod';
import { AuthService } from './auth.service';
import { AuthGuard } from './guards';
import { CurrentUser } from './decorators';
import type { AuthUser } from './types';

/** Brute-force protection: 10 attempts per minute per IP (relaxed under test). Per-account lockout is in AuthService. */
// RATE_LIMIT_LOGIN (per IP per minute) can raise the production default of 10 for e2e or load environments.
const LOGIN_LIMIT = process.env.NODE_ENV === 'test' ? 10_000 : /^\d+$/.test(process.env.RATE_LIMIT_LOGIN ?? '') ? Number(process.env.RATE_LIMIT_LOGIN) : 10;
/** Signups: 5 per hour per IP. Password changes: 5 per minute per IP. */
const SIGNUP_LIMIT = process.env.NODE_ENV === 'test' ? 10_000 : 5;
const PASSWORD_LIMIT = process.env.NODE_ENV === 'test' ? 10_000 : 5;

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

  /** Self-service onboarding: creates a DRAFT business and its owner, returns a session like login. */
  @Post('signup')
  @Throttle({ default: { limit: SIGNUP_LIMIT, ttl: 3_600_000 } })
  signup(@Body() body: unknown) {
    return this.auth.signup(parse(signupSchema, body));
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUser() user: AuthUser) {
    const mustChangePassword = await this.auth.mustChangePassword(user.id);
    return { user: { ...user, mustChangePassword }, mustChangePassword, platformAdmin: await this.auth.isPlatformAdmin(user.id), platformPermissions: await this.auth.platformPermissions(user.id), memberships: await this.auth.membershipDetails(user.id) };
  }

  @Post('password')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @Throttle({ default: { limit: PASSWORD_LIMIT, ttl: 60_000 } })
  password(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { currentPassword, newPassword } = parse(passwordChangeSchema, body);
    return this.auth.changePassword(user.id, currentPassword, newPassword);
  }

  /** Your own account: profile, two-step sign-in, last sign-in, businesses and roles, Tanco staff access. */
  @Get('account')
  @UseGuards(AuthGuard)
  account(@CurrentUser() user: AuthUser) {
    return this.auth.account(user.id);
  }

  /** Change your name; returns a fresh session. */
  @Patch('account')
  @UseGuards(AuthGuard)
  @Throttle({ default: { limit: PASSWORD_LIMIT, ttl: 60_000 } })
  updateAccount(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.auth.updateAccount(user.id, parse(accountUpdateSchema, body).name);
  }

  /** Sign out every other device; this one gets a fresh session. */
  @Post('sessions/sign-out-others')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @Throttle({ default: { limit: PASSWORD_LIMIT, ttl: 60_000 } })
  signOutOthers(@CurrentUser() user: AuthUser) {
    return this.auth.signOutOthers(user.id);
  }

  /** Tokens are stateless; the client drops it. Kept for API symmetry and future revocation. */
  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  logout() {
    return;
  }
}

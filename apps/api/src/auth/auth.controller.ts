import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { Env } from '@famfin/config';
import { ENV } from '../config/env.token.js';
import { Public, Throttle } from '../common/decorators.js';
import { CryptoService } from '../common/crypto.service.js';
import { ApiError } from '../common/errors.js';
import { AuthService } from './auth.service.js';
import type { RequestMeta } from './auth.service.js';
import {
  clearRefreshCookie,
  cookiesOf,
  DEVICE_COOKIE,
  isTrustedOrigin,
  REFRESH_COOKIE,
  setDeviceCookie,
  setRefreshCookie,
} from './cookies.js';
import {
  ChallengeResponse,
  EmailDto,
  LoginDto,
  ResendOtpDto,
  ResetPasswordDto,
  SessionResponse,
  SignupDto,
  VerifyOtpDto,
} from './dto.js';
import type { IssuedSession } from './session.service.js';

type Req = Request & { id?: string };

@ApiTags('auth')
@Public()
@Throttle('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private meta(req: Req): RequestMeta {
    return { requestId: req.id, userAgent: req.headers['user-agent'] };
  }

  /** Random per-browser identifier (HttpOnly cookie) used only for new-device detection. */
  private device(req: Req, res: Response): string {
    const existing = cookiesOf(req)[DEVICE_COOKIE];
    if (existing && /^[A-Za-z0-9_-]{20,100}$/.test(existing)) return existing;
    const fresh = this.crypto.randomToken(32);
    setDeviceCookie(res, this.env, fresh);
    return fresh;
  }

  private session(res: Response, s: IssuedSession): SessionResponse {
    setRefreshCookie(res, this.env, s.refreshToken, s.refreshExpiresAt);
    return {
      status: 'authenticated',
      accessToken: s.accessToken,
      expiresIn: s.expiresIn,
      activeHouseholdId: s.activeHouseholdId,
    };
  }

  @Post('signup')
  @HttpCode(202)
  @ApiOperation({ summary: 'Create account + household (or join via invite); sends an email OTP' })
  @ApiResponse({ status: 202, type: ChallengeResponse, description: 'Always 202 (no enumeration)' })
  async signup(@Body() dto: SignupDto, @Req() req: Req): Promise<ChallengeResponse> {
    const { challengeId } = await this.auth.signup(dto, this.meta(req));
    return { challengeId, purpose: 'signup', verificationRequired: this.env.EMAIL_OTP_REQUIRED };
  }

  @Post('otp/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify a signup or new-device login code and start a session' })
  @ApiResponse({ status: 200, type: SessionResponse })
  @ApiResponse({
    status: 422,
    description: 'otp_invalid (expired, wrong, replayed or locked: indistinguishable)',
  })
  async verify(
    @Body() dto: VerifyOtpDto,
    @Req() req: Req,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const device = this.device(req, res);
    return this.session(res, await this.auth.verifyOtp(dto, device, this.meta(req)));
  }

  @Post('otp/resend')
  @HttpCode(202)
  @ApiOperation({ summary: 'Resend a code (cooldown + hourly cap enforced silently; always 202)' })
  async resend(@Body() dto: ResendOtpDto): Promise<{ status: 'accepted' }> {
    await this.auth.resend(dto.challengeId);
    return { status: 'accepted' };
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Password login. New devices require an emailed code (step-up).' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Req,
    @Res({ passthrough: true }) res: Response,
  ): Promise<
    SessionResponse | { status: 'otp_required' | 'verification_required'; challengeId: string }
  > {
    const device = this.device(req, res);
    const result = await this.auth.login(dto, device, this.meta(req));
    if (result.status === 'authenticated') return this.session(res, result.session);
    return result;
  }

  private assertTrusted(req: Req): void {
    if (!isTrustedOrigin(req, this.env)) {
      throw new ApiError(403, 'csrf_rejected', 'Request origin was not accepted.');
    }
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the refresh cookie and mint a new access token' })
  async refresh(
    @Req() req: Req,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    this.assertTrusted(req);
    try {
      return this.session(
        res,
        await this.auth.refresh(cookiesOf(req)[REFRESH_COOKIE], this.meta(req)),
      );
    } catch (e) {
      clearRefreshCookie(res, this.env);
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke the session family and clear the refresh cookie' })
  async logout(@Req() req: Req, @Res({ passthrough: true }) res: Response): Promise<void> {
    this.assertTrusted(req);
    await this.auth.logout(cookiesOf(req)[REFRESH_COOKIE], this.meta(req));
    clearRefreshCookie(res, this.env);
  }

  @Post('password/forgot')
  @HttpCode(202)
  @ApiOperation({ summary: 'Request a password-reset code (always 202)' })
  async forgot(@Body() dto: EmailDto): Promise<ChallengeResponse> {
    const { challengeId } = await this.auth.forgotPassword(dto.email);
    return { challengeId, purpose: 'password_reset' };
  }

  @Post('password/verify-code')
  @HttpCode(204)
  @ApiOperation({ summary: 'Check a reset code without using it up (wrong guesses count)' })
  async verifyResetCode(@Body() dto: VerifyOtpDto): Promise<void> {
    await this.auth.verifyResetCode(dto);
  }

  @Post('password/reset')
  @HttpCode(204)
  @ApiOperation({ summary: 'Reset password with a code; revokes all sessions' })
  async reset(@Body() dto: ResetPasswordDto, @Req() req: Req): Promise<void> {
    await this.auth.resetPassword(dto, this.meta(req));
  }
}

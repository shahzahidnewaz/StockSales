import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { RateLimit } from '../common/rate-limit';
import { AuthService, REFRESH_COOKIE } from './auth.service';
import { CurrentUser } from './current-user.decorator';
import type { AuthenticatedUser } from './authenticated-user';
import { ChangePasswordDto, LoginDto } from './dto/auth.dto';
import { AllowPasswordReset, Public } from './roles.decorator';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @RateLimit('LOGIN_RATE_LIMIT_PER_MINUTE')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.login(dto);
    this.setRefreshCookie(response, result.refreshToken);
    return {
      accessToken: result.accessToken,
      expiresIn: result.expiresIn,
      user: serialiseUser(result.user),
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.refresh(request.cookies?.[REFRESH_COOKIE]);
    this.setRefreshCookie(response, result.refreshToken);
    return {
      accessToken: result.accessToken,
      expiresIn: result.expiresIn,
      user: serialiseUser(result.user),
    };
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request.cookies?.[REFRESH_COOKIE]);
    response.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  }

  @AllowPasswordReset()
  @Post('me/password')
  @HttpCode(204)
  async changePassword(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangePasswordDto) {
    await this.auth.changeOwnPassword(user.id, dto);
  }

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return serialiseUser(user);
  }

  private setRefreshCookie(response: Response, token: string): void {
    const hours = this.config.get<number>('JWT_REFRESH_TTL_HOURS', 8);
    response.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: this.config.get<boolean>('COOKIE_SECURE', false),
      sameSite: 'strict',
      path: '/api/v1/auth',
      maxAge: hours * 3_600_000,
    });
  }
}

function serialiseUser(user: AuthenticatedUser) {
  return {
    id: user.id.toString(),
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    mustResetPw: user.mustResetPw,
  };
}

import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.module';
import { badRequest, tooManyRequests, unauthorized } from '../common/problem-details.exception';
import { PasswordService } from './password.service';
import type { AuthenticatedUser } from './authenticated-user';
import type { ChangePasswordDto, LoginDto } from './dto/auth.dto';

export const REFRESH_COOKIE = 'stocksales_refresh';

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthenticatedUser;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly config: ConfigService,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    const user = await this.prisma.user.findFirst({
      where: { username: { equals: dto.username, mode: 'insensitive' } },
    });

    if (!user || !user.isActive) {
      throw unauthorized('INVALID_CREDENTIALS', 'Invalid username or password');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const retryAfter = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
      throw tooManyRequests(
        'TEMPORARILY_LOCKED',
        'Too many failed sign-in attempts. Try again later.',
        retryAfter,
      );
    }

    const valid = await this.passwords.verify(user.passwordHash, dto.password);
    if (!valid) {
      await this.registerFailure(user.id, user.failedLogins, user.updatedAt);
      throw unauthorized('INVALID_CREDENTIALS', 'Invalid username or password');
    }

    if (user.failedLogins > 0 || user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: 0, lockedUntil: null },
      });
    }

    const authUser: AuthenticatedUser = {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      mustResetPw: user.mustResetPw,
    };

    const accessToken = await this.signAccess(authUser);
    const refreshToken = await this.issueRefresh(user.id);

    return {
      accessToken,
      refreshToken,
      expiresIn: this.accessTtlSeconds(),
      user: authUser,
    };
  }

  async refresh(refreshToken: string | undefined): Promise<LoginResult> {
    if (!refreshToken) {
      throw unauthorized('UNAUTHENTICATED', 'No refresh token was supplied.');
    }

    const tokenHash = hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) {
      throw unauthorized('UNAUTHENTICATED', 'Your session has expired. Sign in again.');
    }

    if (!stored.user.isActive) {
      throw unauthorized('UNAUTHENTICATED', 'This account is no longer active.');
    }

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const authUser: AuthenticatedUser = {
      id: stored.user.id,
      username: stored.user.username,
      fullName: stored.user.fullName,
      role: stored.user.role,
      mustResetPw: stored.user.mustResetPw,
    };

    return {
      accessToken: await this.signAccess(authUser),
      refreshToken: await this.issueRefresh(stored.user.id),
      expiresIn: this.accessTtlSeconds(),
      user: authUser,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: bigint): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changeOwnPassword(userId: bigint, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    const valid = await this.passwords.verify(user.passwordHash, dto.currentPassword);
    if (!valid) {
      throw badRequest('CURRENT_PASSWORD_WRONG', 'The current password is wrong.');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw badRequest('VALIDATION_FAILED', 'The new password must differ from the current one.');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await this.passwords.hash(dto.newPassword), mustResetPw: false },
    });

    await this.revokeAllForUser(userId);
  }

  private async registerFailure(userId: bigint, currentFailures: number, lastTouched: Date): Promise<void> {
    const max = this.config.get<number>('LOGIN_MAX_FAILURES', 5);
    const windowMs = this.config.get<number>('LOGIN_WINDOW_MINUTES', 15) * 60_000;
    const insideWindow = Date.now() - lastTouched.getTime() <= windowMs;
    const failures = insideWindow ? currentFailures + 1 : 1;

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedLogins: failures,
        lockedUntil: failures >= max ? new Date(Date.now() + windowMs) : null,
      },
    });
  }

  private signAccess(user: AuthenticatedUser): Promise<string> {
    return this.jwt.signAsync(
      {
        sub: user.id.toString(),
        username: user.username,
        role: user.role,
        mustResetPw: user.mustResetPw,
      },
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get<string>('JWT_ACCESS_TTL', '15m'),
      },
    );
  }

  private async issueRefresh(userId: bigint): Promise<string> {
    const token = randomBytes(48).toString('base64url');
    const hours = this.config.get<number>('JWT_REFRESH_TTL_HOURS', 8);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + hours * 3_600_000),
      },
    });

    return token;
  }

  private accessTtlSeconds(): number {
    const ttl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    const match = /^(\d+)([smhd])$/.exec(ttl);
    if (!match) return 900;
    const value = Number(match[1]);
    const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2] as 's' | 'm' | 'h' | 'd'];
    return value * unit;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

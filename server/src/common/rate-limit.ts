import { CanActivate, ExecutionContext, Injectable, SetMetadata, createParamDecorator } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { tooManyRequests } from './problem-details.exception';

interface Bucket {
  count: number;
  resetAt: number;
}

export type RateLimitBucket = 'LOGIN_RATE_LIMIT_PER_MINUTE' | 'STOCK_RATE_LIMIT_PER_MINUTE';

export const RATE_LIMIT_KEY = 'rateLimit';
export const RateLimit = (bucket: RateLimitBucket) => SetMetadata(RATE_LIMIT_KEY, bucket);

export const ClientIp = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const request = ctx.switchToHttp().getRequest<Request>();
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
});

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const bucketName = this.reflector.getAllAndOverride<RateLimitBucket>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!bucketName) return true;

    const perMinute = this.config.get<number>(bucketName);
    if (!perMinute) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: { id?: bigint } }>();
    const subject = request.user?.id ? `user:${request.user.id}` : `ip:${request.ip}`;
    const key = `${bucketName}:${subject}`;

    const now = Date.now();
    const bucket = this.buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + 60_000 });
      return true;
    }

    if (bucket.count >= perMinute) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      throw tooManyRequests('RATE_LIMITED', 'Too many requests. Try again shortly.', retryAfter);
    }

    bucket.count += 1;
    return true;
  }
}

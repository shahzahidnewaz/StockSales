import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';
import { IdempotencyService } from './idempotency.service';

export const IdempotencyKey = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const request = ctx.switchToHttp().getRequest<Request>();
  return IdempotencyService.assertKeyFormat(request.header('Idempotency-Key'));
});

import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';
import { badRequest, unprocessable } from './problem-details.exception';

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface IdempotentResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  static assertKeyFormat(key: string | undefined): string {
    if (!key) {
      throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'The Idempotency-Key header is required for this request.');
    }
    if (!UUID_V4_PATTERN.test(key)) {
      throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'The Idempotency-Key header must be a UUID v4.');
    }
    return key;
  }

  async run<T>(
    userId: bigint,
    key: string,
    payload: unknown,
    work: (tx: Prisma.TransactionClient) => Promise<{ status: number; body: T }>,
  ): Promise<IdempotentResult<T>> {
    const requestHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');

    const existing = await this.find(userId, key);
    if (existing) return this.replay<T>(existing, requestHash);

    return this.prisma.$transaction(async (tx) => {
      const inserted = await tx.$executeRaw`
        INSERT INTO idempotency_keys (user_id, key, request_hash)
        VALUES (${userId}, ${key}::uuid, ${requestHash})
        ON CONFLICT (user_id, key) DO NOTHING
      `;

      if (inserted === 0) {
        const raced = await this.find(userId, key, tx);
        if (raced) return this.replay<T>(raced, requestHash);
      }

      const result = await work(tx);

      await tx.idempotencyKey.update({
        where: { userId_key: { userId, key } },
        data: {
          responseCode: result.status,
          responseBody: JSON.parse(JSON.stringify(result.body)) as Prisma.InputJsonValue,
        },
      });

      return { ...result, replayed: false };
    });
  }

  private async find(userId: bigint, key: string, client: Prisma.TransactionClient | PrismaService = this.prisma) {
    return client.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
  }

  private replay<T>(
    row: { requestHash: string; responseCode: number | null; responseBody: Prisma.JsonValue },
    requestHash: string,
  ): IdempotentResult<T> {
    if (row.requestHash !== requestHash) {
      throw unprocessable(
        'IDEMPOTENCY_KEY_REUSED',
        'This Idempotency-Key was already used with a different request body.',
      );
    }
    if (row.responseCode === null || row.responseBody === null) {
      throw unprocessable(
        'IDEMPOTENCY_KEY_IN_FLIGHT',
        'A request with this Idempotency-Key is still being processed.',
      );
    }
    return { status: row.responseCode, body: row.responseBody as T, replayed: true };
  }
}

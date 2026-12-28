import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';

export type AuditClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    client: AuditClient,
    entry: {
      entity: string;
      entityId: bigint;
      action: string;
      before?: unknown;
      after?: unknown;
      userId: bigint;
    },
  ): Promise<void> {
    await client.auditLog.create({
      data: {
        entity: entry.entity,
        entityId: entry.entityId,
        action: entry.action,
        beforeJson: entry.before === undefined ? Prisma.JsonNull : (entry.before as Prisma.InputJsonValue),
        afterJson: entry.after === undefined ? Prisma.JsonNull : (entry.after as Prisma.InputJsonValue),
        userId: entry.userId,
      },
    });
  }
}

@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}

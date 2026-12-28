import { Prisma } from '@prisma/client';
import { unprocessable } from './problem-details.exception';

const MONEY_PATTERN = /^\d{1,7}(\.\d{1,2})?$/;

export function parseMoney(value: string, field: string): Prisma.Decimal {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    throw unprocessable('VALIDATION_FAILED', `${field} must be a money amount with at most two decimals.`, [
      { field, message: 'must be a money amount with at most two decimals' },
    ]);
  }
  return new Prisma.Decimal(value);
}

export function toMoneyString(value: Prisma.Decimal | number | string): string {
  return new Prisma.Decimal(value).toFixed(2);
}

export function toMoneyNumber(value: Prisma.Decimal | number | string): number {
  return new Prisma.Decimal(value).toNumber();
}

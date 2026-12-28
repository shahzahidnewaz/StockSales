import { Injectable } from '@nestjs/common';
import { AdjReason, MoveType, Prisma } from '@prisma/client';
import { unprocessable } from '../common/problem-details.exception';

export type LockedProduct = { id: bigint; sku: string; name: string; stockQty: number; isActive: boolean };

export interface StockChange {
  product: LockedProduct;
  quantity: number;
  type: MoveType;
  refType: 'PURCHASE_ORDER' | 'SALES_INVOICE' | 'SALES_RETURN' | 'ADJUSTMENT';
  refId: bigint;
  userId: bigint;
  reason?: AdjReason;
  note?: string;
  field: string;
  requestPhrase?: string;
}

@Injectable()
export class StockService {
  async lockProducts(tx: Prisma.TransactionClient, productIds: bigint[]): Promise<Map<string, LockedProduct>> {
    const unique = [...new Set(productIds)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    if (unique.length === 0) return new Map();

    const rows = await tx.$queryRaw<{ id: bigint; sku: string; name: string; stock_qty: number; is_active: boolean }[]>`
      SELECT id, sku, name, stock_qty, is_active
      FROM products
      WHERE id = ANY(${unique}::bigint[])
      ORDER BY id ASC
      FOR UPDATE
    `;

    const map = new Map<string, LockedProduct>();
    for (const row of rows) {
      map.set(row.id.toString(), {
        id: row.id,
        sku: row.sku,
        name: row.name,
        stockQty: row.stock_qty,
        isActive: row.is_active,
      });
    }

    for (const id of unique) {
      if (!map.has(id.toString())) {
        throw unprocessable('VALIDATION_FAILED', `No product with id ${id.toString()}.`);
      }
    }

    return map;
  }

  async applyChange(tx: Prisma.TransactionClient, change: StockChange): Promise<number> {
    const before = change.product.stockQty;
    const after = before + change.quantity;
    const requested = Math.abs(change.quantity);

    if (after < 0) {
      throw unprocessable(
        'INSUFFICIENT_STOCK',
        `Only ${before} of ${change.product.name} are available; ${change.requestPhrase ?? 'the request asks for'} ${requested}.`,
        [
          {
            field: change.field,
            message: 'not enough stock',
            productId: change.product.id.toString(),
            available: before,
            requested,
          },
        ],
      );
    }

    await tx.product.update({
      where: { id: change.product.id },
      data: { stockQty: after },
    });

    await tx.stockMovement.create({
      data: {
        productId: change.product.id,
        type: change.type,
        quantity: change.quantity,
        stockBefore: before,
        stockAfter: after,
        refType: change.refType,
        refId: change.refId,
        reason: change.reason ?? null,
        note: change.note ?? null,
        userId: change.userId,
      },
    });

    change.product.stockQty = after;
    return after;
  }
}

import { Injectable } from '@nestjs/common';
import { AdjReason, Prisma } from '@prisma/client';
import { IdempotencyService } from '../common/idempotency.service';
import { toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { unprocessable } from '../common/problem-details.exception';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateAdjustmentDto, ListMovementsQuery, ListStockQuery } from './dto/inventory.dto';
import { StockService } from './stock.service';

const DIRECTION: Record<AdjReason, 'down' | 'up' | 'both'> = {
  DAMAGED: 'down',
  LOST: 'down',
  FOUND: 'up',
  MISCOUNT: 'both',
};

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async listStock(query: ListStockQuery) {
    const where: Prisma.ProductWhereInput = { isActive: true };

    if (query.search) {
      where.OR = [
        { sku: { contains: query.search, mode: 'insensitive' } },
        { name: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.categoryId !== undefined) where.categoryId = query.categoryId;
    if (query.lowStock === 'true') {
      where.stockQty = { lt: this.prisma.product.fields.minStock };
    }

    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: { name: 'asc' },
        include: { category: { select: { id: true, name: true } } },
        ...paginate(query.page, query.size),
      }),
      this.prisma.product.count({ where }),
    ]);

    return pageResponse(
      rows.map((row) => ({
        productId: row.id.toString(),
        sku: row.sku,
        name: row.name,
        category: { id: row.category.id, name: row.category.name },
        available: row.stockQty,
        threshold: row.minStock,
        status: row.stockQty === 0 ? 'OUT_OF_STOCK' : row.stockQty < row.minStock ? 'LOW' : 'OK',
        purchasePrice: toMoneyString(row.purchasePrice),
        valueAtPurchasePrice: toMoneyString(new Prisma.Decimal(row.purchasePrice).mul(row.stockQty)),
      })),
      total,
      query.page,
      query.size,
    );
  }

  async listLowStock(limit = 50) {
    const rows = await this.prisma.product.findMany({
      where: { isActive: true, stockQty: { lt: this.prisma.product.fields.minStock } },
      orderBy: { name: 'asc' },
      include: { category: { select: { id: true, name: true } } },
      take: limit,
    });

    return rows
      .map((row) => ({
        productId: row.id.toString(),
        sku: row.sku,
        name: row.name,
        category: { id: row.category.id, name: row.category.name },
        available: row.stockQty,
        threshold: row.minStock,
        shortfall: row.minStock - row.stockQty,
      }))
      .sort((a, b) => b.shortfall - a.shortfall);
  }

  async listMovements(query: ListMovementsQuery) {
    const where: Prisma.StockMovementWhereInput = {};
    if (query.productId !== undefined) where.productId = BigInt(query.productId);
    if (query.type) where.type = query.type;
    if (query.userId !== undefined) where.userId = BigInt(query.userId);
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: endOfDay(query.to) } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: {
          product: { select: { id: true, sku: true, name: true } },
          user: { select: { id: true, fullName: true } },
        },
        ...paginate(query.page, query.size),
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return pageResponse(
      rows.map((row) => ({
        id: row.id.toString(),
        product: { id: row.product.id.toString(), sku: row.product.sku, name: row.product.name },
        type: row.type,
        quantity: row.quantity,
        stockBefore: row.stockBefore,
        stockAfter: row.stockAfter,
        reason: row.reason,
        note: row.note,
        reference: { type: row.refType, id: row.refId.toString() },
        user: { id: row.user.id.toString(), name: row.user.fullName },
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      query.page,
      query.size,
    );
  }

  async adjust(dto: CreateAdjustmentDto, actorId: bigint, key: string) {
    if (dto.quantity === 0) {
      throw unprocessable('VALIDATION_FAILED', 'The adjustment quantity must not be zero.', [
        { field: 'quantity', message: 'must not be zero' },
      ]);
    }

    const direction = DIRECTION[dto.reason];
    if ((direction === 'down' && dto.quantity > 0) || (direction === 'up' && dto.quantity < 0)) {
      throw unprocessable(
        'REASON_DIRECTION',
        `The reason ${dto.reason} only allows a ${direction === 'down' ? 'decrease' : 'increase'} in stock.`,
        [{ field: 'quantity', message: `must be ${direction === 'down' ? 'negative' : 'positive'} for ${dto.reason}` }],
      );
    }

    const result = await this.idempotency.run(actorId, key, dto, async (tx) => {
      const locked = await this.stock.lockProducts(tx, [BigInt(dto.productId)]);
      const product = locked.get(dto.productId.toString())!;

      if (!product.isActive) {
        throw unprocessable('PRODUCT_INACTIVE', `${product.name} is inactive and cannot be adjusted.`);
      }

      const after = await this.stock.applyChange(tx, {
        product,
        quantity: dto.quantity,
        type: 'ADJUSTMENT',
        refType: 'ADJUSTMENT',
        refId: product.id,
        userId: actorId,
        reason: dto.reason,
        note: dto.note,
        field: 'quantity',
        requestPhrase: 'the adjustment asks for',
      });

      return {
        status: 201,
        body: {
          productId: product.id.toString(),
          sku: product.sku,
          name: product.name,
          quantity: dto.quantity,
          reason: dto.reason,
          note: dto.note,
          stockBefore: after - dto.quantity,
          stockAfter: after,
        },
      };
    });

    return result.body;
  }
}

function endOfDay(date: string): Date {
  const value = new Date(date);
  if (date.length <= 10) value.setUTCHours(23, 59, 59, 999);
  return value;
}

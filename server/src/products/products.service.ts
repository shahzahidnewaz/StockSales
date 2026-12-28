import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { conflict, notFound, unprocessable } from '../common/problem-details.exception';
import { parseMoney, toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateProductDto, ListProductsQuery, UpdateProductDto } from './dto/products.dto';

const PRODUCT_SELECT = {
  id: true,
  sku: true,
  name: true,
  categoryId: true,
  purchasePrice: true,
  sellingPrice: true,
  minStock: true,
  stockQty: true,
  isActive: true,
  createdAt: true,
  category: { select: { id: true, name: true } },
} satisfies Prisma.ProductSelect;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListProductsQuery) {
    const where: Prisma.ProductWhereInput = {};

    if (query.search) {
      where.OR = [
        { sku: { contains: query.search, mode: 'insensitive' } },
        { name: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.categoryId !== undefined) where.categoryId = query.categoryId;
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          ...where,
          ...(query.lowStock ? { stockQty: { lt: this.prisma.product.fields.minStock } } : {}),
        },
        orderBy: [{ name: 'asc' }],
        select: PRODUCT_SELECT,
        ...paginate(query.page, query.size),
      }),
      this.prisma.product.count({
        where: {
          ...where,
          ...(query.lowStock ? { stockQty: { lt: this.prisma.product.fields.minStock } } : {}),
        },
      }),
    ]);

    return pageResponse(rows.map(serialize), total, query.page, query.size);
  }

  async findOne(id: bigint) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: PRODUCT_SELECT,
    });
    if (!product) throw notFound('No product with that id.');

    const movements = await this.prisma.stockMovement.findMany({
      where: { productId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { user: { select: { id: true, fullName: true } } },
    });

    return {
      ...serialize(product),
      movements: movements.map((movement) => ({
        id: movement.id.toString(),
        type: movement.type,
        quantity: movement.quantity,
        stockBefore: movement.stockBefore,
        stockAfter: movement.stockAfter,
        reason: movement.reason,
        note: movement.note,
        reference: { type: movement.refType, id: movement.refId.toString() },
        user: { id: movement.user.id.toString(), name: movement.user.fullName },
        createdAt: movement.createdAt.toISOString(),
      })),
    };
  }

  async create(dto: CreateProductDto, actorId: bigint) {
    await this.assertSkuFree(dto.sku);
    await this.assertCategoryExists(dto.categoryId);

    const purchasePrice = parseMoney(dto.purchasePrice, 'purchasePrice');
    const sellingPrice = parseMoney(dto.sellingPrice, 'sellingPrice');

    const product = await this.prisma.product.create({
      data: {
        sku: dto.sku,
        name: dto.name,
        categoryId: dto.categoryId,
        purchasePrice,
        sellingPrice,
        minStock: dto.minStock,
        createdBy: actorId,
      },
      select: PRODUCT_SELECT,
    });

    await this.audit.record(this.prisma, {
      entity: 'PRODUCT',
      entityId: product.id,
      action: 'CREATED',
      after: auditSnapshot(product),
      userId: actorId,
    });

    return { ...serialize(product), warnings: this.priceWarnings(purchasePrice, sellingPrice) };
  }

  async update(id: bigint, dto: UpdateProductDto, actorId: bigint) {
    const existing = await this.prisma.product.findUnique({ where: { id }, select: PRODUCT_SELECT });
    if (!existing) throw notFound('No product with that id.');

    if (dto.sku !== undefined && dto.sku.toLowerCase() !== existing.sku.toLowerCase()) {
      const moved = await this.prisma.stockMovement.count({ where: { productId: id } });
      if (moved > 0) {
        throw unprocessable(
          'SKU_LOCKED',
          'The SKU cannot change once the product has stock movements.',
          [{ field: 'sku', message: 'is locked because this product has stock movements' }],
        );
      }
      await this.assertSkuFree(dto.sku, id);
    }

    if (dto.categoryId !== undefined) await this.assertCategoryExists(dto.categoryId);

    const data: Prisma.ProductUncheckedUpdateInput = {};
    if (dto.sku !== undefined) data.sku = dto.sku;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
    if (dto.minStock !== undefined) data.minStock = dto.minStock;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    if (dto.purchasePrice !== undefined) data.purchasePrice = parseMoney(dto.purchasePrice, 'purchasePrice');
    if (dto.sellingPrice !== undefined) data.sellingPrice = parseMoney(dto.sellingPrice, 'sellingPrice');

    const updated = await this.prisma.product.update({
      where: { id },
      data,
      select: PRODUCT_SELECT,
    });

    await this.audit.record(this.prisma, {
      entity: 'PRODUCT',
      entityId: id,
      action: 'UPDATED',
      before: auditSnapshot(existing),
      after: auditSnapshot(updated),
      userId: actorId,
    });

    return {
      ...serialize(updated),
      warnings: this.priceWarnings(updated.purchasePrice, updated.sellingPrice),
    };
  }

  private priceWarnings(purchasePrice: Prisma.Decimal, sellingPrice: Prisma.Decimal): string[] {
    return sellingPrice.lessThan(purchasePrice) ? ['Selling price is below purchase price'] : [];
  }

  private async assertSkuFree(sku: string, excludeId?: bigint): Promise<void> {
    const clash = await this.prisma.product.findFirst({
      where: {
        sku: { equals: sku, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw conflict('SKU_TAKEN', 'A product with that SKU already exists.');
  }

  private async assertCategoryExists(categoryId: number): Promise<void> {
    const category = await this.prisma.category.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!category) {
      throw unprocessable('VALIDATION_FAILED', 'No category with that id.', [
        { field: 'categoryId', message: 'must reference an existing category' },
      ]);
    }
  }
}

type ProductRow = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>;

function serialize(product: ProductRow) {
  return {
    id: product.id.toString(),
    sku: product.sku,
    name: product.name,
    category: { id: product.category.id, name: product.category.name },
    purchasePrice: toMoneyString(product.purchasePrice),
    sellingPrice: toMoneyString(product.sellingPrice),
    minStock: product.minStock,
    stockQty: product.stockQty,
    isLowStock: product.stockQty < product.minStock,
    isActive: product.isActive,
    createdAt: product.createdAt.toISOString(),
  };
}

function auditSnapshot(product: ProductRow) {
  return {
    sku: product.sku,
    name: product.name,
    categoryId: product.categoryId,
    purchasePrice: toMoneyString(product.purchasePrice),
    sellingPrice: toMoneyString(product.sellingPrice),
    minStock: product.minStock,
    isActive: product.isActive,
  };
}

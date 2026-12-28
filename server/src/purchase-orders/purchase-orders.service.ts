import { Injectable } from '@nestjs/common';
import { PoStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { nextDocumentNumber } from '../common/document-numbers';
import { IdempotencyService } from '../common/idempotency.service';
import { parseMoney, toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { conflict, notFound, unprocessable } from '../common/problem-details.exception';
import { StockService } from '../inventory/stock.service';
import { PrismaService } from '../prisma/prisma.module';
import type {
  CreatePurchaseOrderDto,
  ListPurchaseOrdersQuery,
  PurchaseOrderLineDto,
  UpdatePurchaseOrderDto,
} from './dto/purchase-orders.dto';

const ORDER_INCLUDE = {
  supplier: { select: { id: true, name: true, phone: true } },
  creator: { select: { id: true, fullName: true } },
  receiver: { select: { id: true, fullName: true } },
  lines: {
    include: { product: { select: { id: true, sku: true, name: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PurchaseOrderInclude;

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListPurchaseOrdersQuery) {
    const where: Prisma.PurchaseOrderWhereInput = {};
    if (query.supplierId !== undefined) where.supplierId = BigInt(query.supplierId);
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.orderDate = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy: [{ orderDate: 'desc' }, { id: 'desc' }],
        include: {
          supplier: { select: { id: true, name: true } },
          _count: { select: { lines: true } },
        },
        ...paginate(query.page, query.size),
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);

    return pageResponse(
      rows.map((row) => ({
        id: row.id.toString(),
        poNumber: row.poNumber,
        supplier: { id: row.supplier.id.toString(), name: row.supplier.name },
        status: row.status,
        orderDate: row.orderDate.toISOString().slice(0, 10),
        expectedDate: row.expectedDate?.toISOString().slice(0, 10) ?? null,
        total: toMoneyString(row.total),
        lineCount: row._count.lines,
        receivedAt: row.receivedAt?.toISOString() ?? null,
      })),
      total,
      query.page,
      query.size,
    );
  }

  async findOne(id: bigint) {
    const order = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!order) throw notFound('No purchase order with that id.');
    return serialize(order);
  }

  async create(dto: CreatePurchaseOrderDto, actorId: bigint) {
    const lines = await this.prepareLines(dto.lines);
    const total = sumLines(lines);

    const supplier = await this.prisma.supplier.findUnique({ where: { id: BigInt(dto.supplierId) } });
    if (!supplier) throw unprocessable('VALIDATION_FAILED', 'No supplier with that id.');
    if (!supplier.isActive) {
      throw unprocessable('SUPPLIER_INACTIVE', `${supplier.name} is inactive and cannot take new orders.`);
    }

    const order = await this.prisma.$transaction(async (tx) => {
      const poNumber = await nextDocumentNumber(tx, 'po_seq', 'PO');
      const created = await tx.purchaseOrder.create({
        data: {
          poNumber,
          supplierId: supplier.id,
          orderDate: new Date(dto.orderDate),
          expectedDate: dto.expectedDate ? new Date(dto.expectedDate) : null,
          total,
          createdBy: actorId,
          lines: { create: lines },
        },
        include: ORDER_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'PURCHASE_ORDER',
        entityId: created.id,
        action: 'CREATED',
        after: { poNumber, supplierId: supplier.id.toString(), total: toMoneyString(total) },
        userId: actorId,
      });

      return created;
    });

    return serialize(order);
  }

  async update(id: bigint, dto: UpdatePurchaseOrderDto, actorId: bigint) {
    const existing = await this.prisma.purchaseOrder.findUnique({ where: { id } });
    if (!existing) throw notFound('No purchase order with that id.');

    if (existing.status !== PoStatus.DRAFT) {
      throw conflict('INVALID_TRANSITION', 'Only a draft purchase order can be edited.');
    }

    const lines = dto.lines ? await this.prepareLines(dto.lines) : null;
    const total = lines ? sumLines(lines) : null;

    if (dto.supplierId !== undefined) {
      const supplier = await this.prisma.supplier.findUnique({ where: { id: BigInt(dto.supplierId) } });
      if (!supplier) throw unprocessable('VALIDATION_FAILED', 'No supplier with that id.');
      if (!supplier.isActive) {
        throw unprocessable('SUPPLIER_INACTIVE', `${supplier.name} is inactive and cannot take new orders.`);
      }
    }

    const order = await this.prisma.$transaction(async (tx) => {
      if (lines) {
        await tx.purchaseOrderLine.deleteMany({ where: { poId: id } });
      }

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(dto.supplierId !== undefined ? { supplierId: BigInt(dto.supplierId) } : {}),
          ...(dto.orderDate ? { orderDate: new Date(dto.orderDate) } : {}),
          ...(dto.expectedDate !== undefined ? { expectedDate: new Date(dto.expectedDate) } : {}),
          ...(lines ? { total: total!, lines: { create: lines } } : {}),
        },
        include: ORDER_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'PURCHASE_ORDER',
        entityId: id,
        action: 'UPDATED',
        userId: actorId,
      });

      return updated;
    });

    return serialize(order);
  }

  async placeOrder(id: bigint, actorId: bigint) {
    const order = await this.prisma.$transaction(async (tx) => {
      const existing = await this.lockOrder(tx, id);

      if (existing.status !== PoStatus.DRAFT) {
        throw conflict('INVALID_TRANSITION', `A ${existing.status} purchase order cannot be marked as ordered.`);
      }

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: PoStatus.ORDERED },
        include: ORDER_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'PURCHASE_ORDER',
        entityId: id,
        action: 'ORDERED',
        before: { status: existing.status },
        after: { status: updated.status },
        userId: actorId,
      });

      return updated;
    });

    return serialize(order);
  }

  async cancel(id: bigint, actorId: bigint) {
    const order = await this.prisma.$transaction(async (tx) => {
      const existing = await this.lockOrder(tx, id);

      if (existing.status === PoStatus.RECEIVED || existing.status === PoStatus.CANCELLED) {
        throw conflict('INVALID_TRANSITION', `A ${existing.status} purchase order cannot be cancelled.`);
      }

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: PoStatus.CANCELLED },
        include: ORDER_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'PURCHASE_ORDER',
        entityId: id,
        action: 'CANCELLED',
        before: { status: existing.status },
        after: { status: updated.status },
        userId: actorId,
      });

      return updated;
    });

    return serialize(order);
  }

  async receive(id: bigint, actorId: bigint, key: string) {
    const result = await this.idempotency.run(actorId, key, { id: id.toString() }, async (tx) => {
      const order = await this.lockOrder(tx, id);

      if (order.status === PoStatus.RECEIVED) {
        throw conflict('ALREADY_RECEIVED', 'This purchase order has already been received.');
      }
      if (order.status !== PoStatus.ORDERED) {
        throw conflict('INVALID_TRANSITION', `A ${order.status} purchase order cannot be received.`);
      }

      const lines = await tx.purchaseOrderLine.findMany({ where: { poId: id }, orderBy: { productId: 'asc' } });
      const locked = await this.stock.lockProducts(
        tx,
        lines.map((line) => line.productId),
      );

      const receivedAt = new Date();

      for (const line of lines) {
        const product = locked.get(line.productId.toString())!;
        await this.stock.applyChange(tx, {
          product,
          quantity: line.quantity,
          type: 'RECEIPT',
          refType: 'PURCHASE_ORDER',
          refId: id,
          userId: actorId,
          field: 'lines',
        });
      }

      await tx.purchaseOrder.update({
        where: { id },
        data: { status: PoStatus.RECEIVED, receivedBy: actorId, receivedAt },
      });

      await this.audit.record(tx, {
        entity: 'PURCHASE_ORDER',
        entityId: id,
        action: 'RECEIVED',
        before: { status: order.status },
        after: { status: PoStatus.RECEIVED, receivedAt: receivedAt.toISOString() },
        userId: actorId,
      });

      const full = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE });
      return { status: 200, body: serialize(full) };
    });

    return result.body;
  }

  private async lockOrder(tx: Prisma.TransactionClient, id: bigint) {
    const rows = await tx.$queryRaw<{ id: bigint; status: PoStatus }[]>`
      SELECT id, status FROM purchase_orders WHERE id = ${id} FOR UPDATE
    `;
    if (rows.length === 0) throw notFound('No purchase order with that id.');
    return rows[0];
  }

  private async prepareLines(lines: PurchaseOrderLineDto[]) {
    const ids = [...new Set(lines.map((line) => BigInt(line.productId)))];
    const products = await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const known = new Set(products.map((product) => product.id.toString()));

    for (const line of lines) {
      if (!known.has(line.productId.toString())) {
        throw unprocessable('VALIDATION_FAILED', `No product with id ${line.productId}.`, [
          { field: 'lines', message: `product ${line.productId} does not exist` },
        ]);
      }
    }

    const seen = new Set<string>();
    for (const line of lines) {
      const key = line.productId.toString();
      if (seen.has(key)) {
        throw unprocessable('VALIDATION_FAILED', 'A product may appear only once per purchase order.', [
          { field: 'lines', message: `product ${line.productId} is duplicated` },
        ]);
      }
      seen.add(key);
    }

    return lines.map((line) => ({
      productId: BigInt(line.productId),
      quantity: line.quantity,
      unitCost: parseMoney(line.unitCost, 'unitCost'),
    }));
  }
}

type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

function sumLines(lines: { unitCost: Prisma.Decimal; quantity: number }[]): Prisma.Decimal {
  return lines.reduce(
    (sum, line) => sum.add(line.unitCost.mul(line.quantity)),
    new Prisma.Decimal(0),
  );
}

function serialize(order: OrderRow) {
  return {
    id: order.id.toString(),
    poNumber: order.poNumber,
    status: order.status,
    supplier: {
      id: order.supplier.id.toString(),
      name: order.supplier.name,
      phone: order.supplier.phone,
    },
    orderDate: order.orderDate.toISOString().slice(0, 10),
    expectedDate: order.expectedDate?.toISOString().slice(0, 10) ?? null,
    lines: order.lines.map((line) => ({
      id: line.id.toString(),
      productId: line.product.id.toString(),
      sku: line.product.sku,
      name: line.product.name,
      quantity: line.quantity,
      unitCost: toMoneyString(line.unitCost),
      lineTotal: toMoneyString(line.lineTotal),
    })),
    total: toMoneyString(order.total),
    createdBy: { id: order.creator.id.toString(), name: order.creator.fullName },
    receivedBy: order.receiver ? { id: order.receiver.id.toString(), name: order.receiver.fullName } : null,
    receivedAt: order.receivedAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
  };
}

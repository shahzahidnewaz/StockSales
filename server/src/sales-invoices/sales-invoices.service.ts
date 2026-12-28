import { Injectable } from '@nestjs/common';
import { InvStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { nextDocumentNumber } from '../common/document-numbers';
import { IdempotencyService } from '../common/idempotency.service';
import { parseMoney, toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { conflict, notFound, unprocessable } from '../common/problem-details.exception';
import { StockService } from '../inventory/stock.service';
import { PrismaService } from '../prisma/prisma.module';
import type {
  ConfirmInvoiceDto,
  CreateInvoiceDto,
  InvoiceLineDto,
  ListInvoicesQuery,
  UpdateInvoiceDto,
} from './dto/sales-invoices.dto';

const INVOICE_INCLUDE = {
  customer: { select: { id: true, name: true, phone: true } },
  creator: { select: { id: true, fullName: true } },
  confirmer: { select: { id: true, fullName: true } },
  lines: {
    include: { product: { select: { id: true, sku: true, name: true, stockQty: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.SalesInvoiceInclude;

@Injectable()
export class SalesInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListInvoicesQuery) {
    const where: Prisma.SalesInvoiceWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.customerId !== undefined) where.customerId = BigInt(query.customerId);
    if (query.createdBy !== undefined) where.createdBy = BigInt(query.createdBy);
    if (query.productId !== undefined) {
      where.lines = { some: { productId: BigInt(query.productId) } };
    }
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: endOfDay(query.to) } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          customer: { select: { id: true, name: true } },
          creator: { select: { id: true, fullName: true } },
          _count: { select: { lines: true } },
        },
        ...paginate(query.page, query.size),
      }),
      this.prisma.salesInvoice.count({ where }),
    ]);

    return pageResponse(
      rows.map((row) => ({
        id: row.id.toString(),
        invoiceNumber: row.invoiceNumber,
        status: row.status,
        customer: { id: row.customer.id.toString(), name: row.customer.name },
        total: toMoneyString(row.total),
        paymentMethod: row.paymentMethod,
        lineCount: row._count.lines,
        createdBy: { id: row.creator.id.toString(), name: row.creator.fullName },
        confirmedAt: row.confirmedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      query.page,
      query.size,
    );
  }

  async findOne(id: bigint) {
    const invoice = await this.prisma.salesInvoice.findUnique({ where: { id }, include: INVOICE_INCLUDE });
    if (!invoice) throw notFound('No invoice with that id.');
    return serialize(invoice);
  }

  async create(dto: CreateInvoiceDto, actorId: bigint) {
    const customerId = await this.resolveCustomer(dto.customerId);
    const lines = await this.prepareLines(dto.lines);

    const invoice = await this.prisma.$transaction(async (tx) => {
      const created = await tx.salesInvoice.create({
        data: {
          customerId,
          total: sumLines(lines),
          createdBy: actorId,
          lines: { create: lines },
        },
        include: INVOICE_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'SALES_INVOICE',
        entityId: created.id,
        action: 'CREATED',
        after: { customerId: customerId.toString(), total: toMoneyString(created.total) },
        userId: actorId,
      });

      return created;
    });

    return serialize(invoice);
  }

  async update(id: bigint, dto: UpdateInvoiceDto, actorId: bigint) {
    const existing = await this.prisma.salesInvoice.findUnique({ where: { id } });
    if (!existing) throw notFound('No invoice with that id.');

    if (existing.status !== InvStatus.DRAFT) {
      throw conflict('INVOICE_LOCKED', `A ${existing.status} invoice cannot be edited.`);
    }

    const lines = dto.lines ? await this.prepareLines(dto.lines) : null;
    const customerId = dto.customerId !== undefined ? await this.resolveCustomer(dto.customerId) : undefined;

    const invoice = await this.prisma.$transaction(async (tx) => {
      if (lines) {
        await tx.salesInvoiceLine.deleteMany({ where: { invoiceId: id } });
      }

      const updated = await tx.salesInvoice.update({
        where: { id },
        data: {
          ...(customerId !== undefined ? { customerId } : {}),
          ...(lines ? { total: sumLines(lines), lines: { create: lines } } : {}),
        },
        include: INVOICE_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'SALES_INVOICE',
        entityId: id,
        action: 'UPDATED',
        userId: actorId,
      });

      return updated;
    });

    return serialize(invoice);
  }

  async confirm(id: bigint, dto: ConfirmInvoiceDto, actorId: bigint, key: string) {
    const result = await this.idempotency.run(
      actorId,
      key,
      { id: id.toString(), paymentMethod: dto.paymentMethod, expectedTotal: dto.expectedTotal ?? null },
      async (tx) => {
        const locked = await this.lockInvoice(tx, id);

        if (locked.status === InvStatus.CONFIRMED) {
          throw conflict('INVOICE_LOCKED', 'This invoice has already been confirmed.');
        }
        if (locked.status !== InvStatus.DRAFT) {
          throw conflict('INVALID_TRANSITION', `A ${locked.status} invoice cannot be confirmed.`);
        }

        const lines = await tx.salesInvoiceLine.findMany({
          where: { invoiceId: id },
          orderBy: { productId: 'asc' },
        });

        if (lines.length === 0) {
          throw unprocessable('VALIDATION_FAILED', 'An invoice needs at least one line.');
        }

        const products = await this.stock.lockProducts(
          tx,
          lines.map((line) => line.productId),
        );

        for (const line of lines) {
          const product = products.get(line.productId.toString())!;
          if (!product.isActive) {
            throw unprocessable('PRODUCT_INACTIVE', `${product.name} is inactive and cannot be sold.`);
          }
        }

        const total = lines.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0));

        if (dto.expectedTotal !== undefined && !parseMoney(dto.expectedTotal, 'expectedTotal').equals(total)) {
          throw conflict(
            'PRICE_CHANGED',
            `The invoice total is now ${toMoneyString(total)}; the request expected ${dto.expectedTotal}.`,
          );
        }

        const stockAfter = new Map<string, number>();
        for (const line of lines) {
          const product = products.get(line.productId.toString())!;
          stockAfter.set(
            product.id.toString(),
            await this.stock.applyChange(tx, {
              product,
              quantity: -line.quantity,
              type: 'SALE',
              refType: 'SALES_INVOICE',
              refId: id,
              userId: actorId,
              field: `lines[${lines.indexOf(line)}].quantity`,
              requestPhrase: 'the invoice asks for',
            }),
          );
        }

        const invoiceNumber = await nextDocumentNumber(tx, 'invoice_seq', 'INV');
        const confirmedAt = new Date();

        await tx.salesInvoice.update({
          where: { id },
          data: {
            invoiceNumber,
            status: InvStatus.CONFIRMED,
            paymentMethod: dto.paymentMethod,
            confirmedBy: actorId,
            confirmedAt,
            total,
          },
        });

        await this.audit.record(tx, {
          entity: 'SALES_INVOICE',
          entityId: id,
          action: 'CONFIRMED',
          before: { status: InvStatus.DRAFT },
          after: {
            status: InvStatus.CONFIRMED,
            invoiceNumber,
            paymentMethod: dto.paymentMethod,
            total: toMoneyString(total),
          },
          userId: actorId,
        });

        const full = await tx.salesInvoice.findUniqueOrThrow({ where: { id }, include: INVOICE_INCLUDE });
        const body = serialize(full);

        body.lines = body.lines.map((line) => ({
          ...line,
          stockAfter: stockAfter.get(line.productId) ?? line.stockAfter,
        }));

        return { status: 200, body };
      },
    );

    return result.body;
  }

  async cancel(id: bigint, actorId: bigint) {
    const invoice = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockInvoice(tx, id);

      if (locked.status !== InvStatus.DRAFT) {
        throw conflict('INVOICE_LOCKED', `A ${locked.status} invoice cannot be cancelled.`);
      }

      const updated = await tx.salesInvoice.update({
        where: { id },
        data: { status: InvStatus.CANCELLED },
        include: INVOICE_INCLUDE,
      });

      await this.audit.record(tx, {
        entity: 'SALES_INVOICE',
        entityId: id,
        action: 'CANCELLED',
        before: { status: locked.status },
        after: { status: InvStatus.CANCELLED },
        userId: actorId,
      });

      return updated;
    });

    return serialize(invoice);
  }

  async printView(id: bigint) {
    const invoice = await this.prisma.salesInvoice.findUnique({ where: { id }, include: INVOICE_INCLUDE });
    if (!invoice) throw notFound('No invoice with that id.');

    const returns = await this.prisma.salesReturn.findMany({
      where: { invoiceId: id },
      include: { lines: true },
    });

    return {
      ...serialize(invoice),
      returns: returns.map((entry) => ({
        returnNumber: entry.returnNumber,
        refundTotal: toMoneyString(entry.refundTotal),
        processedAt: entry.processedAt.toISOString(),
        quantity: entry.lines.reduce((sum, line) => sum + line.quantity, 0),
      })),
    };
  }

  private async lockInvoice(tx: Prisma.TransactionClient, id: bigint) {
    const rows = await tx.$queryRaw<{ id: bigint; status: InvStatus }[]>`
      SELECT id, status FROM sales_invoices WHERE id = ${id} FOR UPDATE
    `;
    if (rows.length === 0) throw notFound('No invoice with that id.');
    return rows[0];
  }

  private async resolveCustomer(customerId?: number): Promise<bigint> {
    if (customerId === undefined) {
      const walkIn = await this.prisma.customer.findFirstOrThrow({ where: { isWalkIn: true } });
      return walkIn.id;
    }

    const customer = await this.prisma.customer.findUnique({ where: { id: BigInt(customerId) } });
    if (!customer) throw unprocessable('VALIDATION_FAILED', 'No customer with that id.');
    if (!customer.isActive) {
      throw unprocessable('CUSTOMER_INACTIVE', `${customer.name} is inactive and cannot be invoiced.`);
    }
    return customer.id;
  }

  private async prepareLines(lines: InvoiceLineDto[]) {
    const ids = [...new Set(lines.map((line) => BigInt(line.productId)))];
    const products = await this.prisma.product.findMany({ where: { id: { in: ids } } });
    const byId = new Map(products.map((product) => [product.id.toString(), product]));

    const seen = new Set<string>();
    const prepared: { productId: bigint; quantity: number; unitPrice: Prisma.Decimal }[] = [];

    for (const [index, line] of lines.entries()) {
      const product = byId.get(line.productId.toString());
      if (!product) {
        throw unprocessable('VALIDATION_FAILED', `No product with id ${line.productId}.`, [
          { field: `lines[${index}].productId`, message: 'must reference an existing product' },
        ]);
      }
      if (!product.isActive) {
        throw unprocessable('PRODUCT_INACTIVE', `${product.name} is inactive and cannot be sold.`, [
          { field: `lines[${index}].productId`, message: 'product is inactive' },
        ]);
      }
      if (seen.has(product.id.toString())) {
        throw unprocessable('VALIDATION_FAILED', 'A product may appear only once per invoice.', [
          { field: `lines[${index}].productId`, message: 'product is duplicated' },
        ]);
      }
      seen.add(product.id.toString());

      prepared.push({
        productId: product.id,
        quantity: line.quantity,
        unitPrice: product.sellingPrice,
      });
    }

    return prepared;
  }
}

type InvoiceRow = Prisma.SalesInvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

function sumLines(lines: { unitPrice: Prisma.Decimal; quantity: number }[]): Prisma.Decimal {
  return lines.reduce(
    (sum, line) => sum.add(line.unitPrice.mul(line.quantity)),
    new Prisma.Decimal(0),
  );
}

function serialize(invoice: InvoiceRow) {
  return {
    id: invoice.id.toString(),
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    customer: {
      id: invoice.customer.id.toString(),
      name: invoice.customer.name,
      phone: invoice.customer.phone,
    },
    lines: invoice.lines.map((line) => ({
      id: line.id.toString(),
      productId: line.product.id.toString(),
      sku: line.product.sku,
      name: line.product.name,
      quantity: line.quantity,
      unitPrice: toMoneyString(line.unitPrice),
      lineTotal: toMoneyString(line.lineTotal),
      stockAfter: line.product.stockQty,
    })),
    total: toMoneyString(invoice.total),
    paymentMethod: invoice.paymentMethod,
    createdBy: { id: invoice.creator.id.toString(), name: invoice.creator.fullName },
    confirmedBy: invoice.confirmer
      ? { id: invoice.confirmer.id.toString(), name: invoice.confirmer.fullName }
      : null,
    confirmedAt: invoice.confirmedAt?.toISOString() ?? null,
    createdAt: invoice.createdAt.toISOString(),
  };
}

function endOfDay(date: string): Date {
  const value = new Date(date);
  if (date.length <= 10) value.setUTCHours(23, 59, 59, 999);
  return value;
}

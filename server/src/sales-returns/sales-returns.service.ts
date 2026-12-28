import { Injectable } from '@nestjs/common';
import { InvStatus, ItemCondition, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { nextDocumentNumber } from '../common/document-numbers';
import { IdempotencyService } from '../common/idempotency.service';
import { toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { notFound, unprocessable } from '../common/problem-details.exception';
import { StockService } from '../inventory/stock.service';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateReturnDto, ListReturnsQuery } from './dto/sales-returns.dto';

const RETURN_INCLUDE = {
  invoice: { select: { id: true, invoiceNumber: true, customer: { select: { id: true, name: true } } } },
  processor: { select: { id: true, fullName: true } },
  lines: {
    include: {
      invoiceLine: { include: { product: { select: { id: true, sku: true, name: true } } } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.SalesReturnInclude;

@Injectable()
export class SalesReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListReturnsQuery) {
    const where: Prisma.SalesReturnWhereInput = {};
    if (query.invoiceId !== undefined) where.invoiceId = BigInt(query.invoiceId);
    if (query.customerId !== undefined) where.invoice = { customerId: BigInt(query.customerId) };
    if (query.from || query.to) {
      where.processedAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: endOfDay(query.to) } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.salesReturn.findMany({
        where,
        orderBy: { processedAt: 'desc' },
        include: {
          invoice: { select: { id: true, invoiceNumber: true, customer: { select: { name: true } } } },
          processor: { select: { id: true, fullName: true } },
          _count: { select: { lines: true } },
        },
        ...paginate(query.page, query.size),
      }),
      this.prisma.salesReturn.count({ where }),
    ]);

    return pageResponse(
      rows.map((row) => ({
        id: row.id.toString(),
        returnNumber: row.returnNumber,
        invoice: {
          id: row.invoice.id.toString(),
          invoiceNumber: row.invoice.invoiceNumber,
          customerName: row.invoice.customer.name,
        },
        reason: row.reason,
        refundTotal: toMoneyString(row.refundTotal),
        lineCount: row._count.lines,
        processedBy: { id: row.processor.id.toString(), name: row.processor.fullName },
        processedAt: row.processedAt.toISOString(),
      })),
      total,
      query.page,
      query.size,
    );
  }

  async findOne(id: bigint) {
    const entry = await this.prisma.salesReturn.findUnique({ where: { id }, include: RETURN_INCLUDE });
    if (!entry) throw notFound('No return with that id.');
    return serialize(entry);
  }

  async returnable(invoiceId: bigint) {
    const invoice = await this.prisma.salesInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        lines: {
          include: {
            product: { select: { id: true, sku: true, name: true } },
            returnLines: { select: { quantity: true } },
          },
        },
      },
    });
    if (!invoice) throw notFound('No invoice with that id.');

    return {
      invoiceId: invoice.id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      lines: invoice.lines.map((line) => {
        const returned = line.returnLines.reduce((sum, entry) => sum + entry.quantity, 0);
        return {
          invoiceLineId: line.id.toString(),
          productId: line.product.id.toString(),
          sku: line.product.sku,
          name: line.product.name,
          sold: line.quantity,
          returned,
          returnable: line.quantity - returned,
          unitPrice: toMoneyString(line.unitPrice),
        };
      }),
    };
  }

  async create(dto: CreateReturnDto, actorId: bigint, key: string) {
    const result = await this.idempotency.run(actorId, key, dto, async (tx) => {
      const invoiceRows = await tx.$queryRaw<{ id: bigint; status: InvStatus }[]>`
        SELECT id, status FROM sales_invoices WHERE id = ${BigInt(dto.invoiceId)} FOR UPDATE
      `;
      if (invoiceRows.length === 0) throw notFound('No invoice with that id.');
      if (invoiceRows[0].status !== InvStatus.CONFIRMED) {
        throw unprocessable('VALIDATION_FAILED', 'Only a confirmed invoice can be returned.');
      }

      const lineIds = [...new Set(dto.lines.map((line) => BigInt(line.invoiceLineId)))].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      );

      const invoiceLines = await tx.$queryRaw<
        { id: bigint; product_id: bigint; quantity: number; unit_price: Prisma.Decimal }[]
      >`
        SELECT id, product_id, quantity, unit_price
        FROM sales_invoice_lines
        WHERE id = ANY(${lineIds}::bigint[]) AND invoice_id = ${BigInt(dto.invoiceId)}
        ORDER BY id ASC
        FOR UPDATE
      `;

      const byId = new Map(invoiceLines.map((line) => [line.id.toString(), line]));

      for (const [index, line] of dto.lines.entries()) {
        if (!byId.has(line.invoiceLineId.toString())) {
          throw unprocessable('VALIDATION_FAILED', 'That line does not belong to this invoice.', [
            { field: `lines[${index}].invoiceLineId`, message: 'must belong to the invoice' },
          ]);
        }
      }

      const returnedRows = await tx.$queryRaw<{ invoice_line_id: bigint; returned: number }[]>`
        SELECT invoice_line_id, COALESCE(SUM(quantity), 0)::int AS returned
        FROM sales_return_lines
        WHERE invoice_line_id = ANY(${lineIds}::bigint[])
        GROUP BY invoice_line_id
      `;
      const alreadyReturned = new Map(returnedRows.map((row) => [row.invoice_line_id.toString(), row.returned]));

      for (const [index, line] of dto.lines.entries()) {
        const invoiceLine = byId.get(line.invoiceLineId.toString())!;
        const returned = alreadyReturned.get(line.invoiceLineId.toString()) ?? 0;
        const remaining = invoiceLine.quantity - returned;

        if (line.quantity > remaining) {
          throw unprocessable(
            'RETURN_EXCEEDS_SOLD',
            `Only ${remaining} of the ${invoiceLine.quantity} sold units can still be returned; the request asks for ${line.quantity}.`,
            [
              {
                field: `lines[${index}].quantity`,
                message: 'exceeds the returnable quantity',
                invoiceLineId: line.invoiceLineId.toString(),
                sold: invoiceLine.quantity,
                alreadyReturned: returned,
                returnable: remaining,
                requested: line.quantity,
              },
            ],
          );
        }
      }

      const resellableProductIds = dto.lines
        .filter((line) => line.condition === ItemCondition.RESELLABLE)
        .map((line) => byId.get(line.invoiceLineId.toString())!.product_id);

      const locked = await this.stock.lockProducts(tx, resellableProductIds);

      const returnNumber = await nextDocumentNumber(tx, 'return_seq', 'RET');
      let refundTotal = new Prisma.Decimal(0);

      const created = await tx.salesReturn.create({
        data: {
          returnNumber,
          invoiceId: BigInt(dto.invoiceId),
          reason: dto.reason,
          refundTotal: new Prisma.Decimal(0),
          processedBy: actorId,
          lines: {
            create: dto.lines.map((line) => {
              const invoiceLine = byId.get(line.invoiceLineId.toString())!;
              const refundAmount = invoiceLine.unit_price.mul(line.quantity);
              refundTotal = refundTotal.add(refundAmount);
              return {
                invoiceLineId: invoiceLine.id,
                quantity: line.quantity,
                condition: line.condition,
                refundAmount,
              };
            }),
          },
        },
      });

      for (const line of dto.lines) {
        if (line.condition !== ItemCondition.RESELLABLE) continue;
        const invoiceLine = byId.get(line.invoiceLineId.toString())!;
        const product = locked.get(invoiceLine.product_id.toString())!;

        await this.stock.applyChange(tx, {
          product,
          quantity: line.quantity,
          type: 'RETURN',
          refType: 'SALES_RETURN',
          refId: created.id,
          userId: actorId,
          field: 'lines',
          requestPhrase: 'the return asks for',
        });
      }

      await tx.salesReturn.update({ where: { id: created.id }, data: { refundTotal } });

      await this.audit.record(tx, {
        entity: 'SALES_RETURN',
        entityId: created.id,
        action: 'CREATED',
        after: {
          returnNumber,
          invoiceId: dto.invoiceId.toString(),
          refundTotal: toMoneyString(refundTotal),
        },
        userId: actorId,
      });

      const full = await tx.salesReturn.findUniqueOrThrow({ where: { id: created.id }, include: RETURN_INCLUDE });
      return { status: 201, body: serialize(full) };
    });

    return result.body;
  }
}

type ReturnRow = Prisma.SalesReturnGetPayload<{ include: typeof RETURN_INCLUDE }>;

function serialize(entry: ReturnRow) {
  return {
    id: entry.id.toString(),
    returnNumber: entry.returnNumber,
    invoice: {
      id: entry.invoice.id.toString(),
      invoiceNumber: entry.invoice.invoiceNumber,
      customer: { id: entry.invoice.customer.id.toString(), name: entry.invoice.customer.name },
    },
    reason: entry.reason,
    refundTotal: toMoneyString(entry.refundTotal),
    lines: entry.lines.map((line) => ({
      id: line.id.toString(),
      invoiceLineId: line.invoiceLine.id.toString(),
      productId: line.invoiceLine.product.id.toString(),
      sku: line.invoiceLine.product.sku,
      name: line.invoiceLine.product.name,
      quantity: line.quantity,
      condition: line.condition,
      refundAmount: toMoneyString(line.refundAmount),
    })),
    processedBy: { id: entry.processor.id.toString(), name: entry.processor.fullName },
    processedAt: entry.processedAt.toISOString(),
  };
}

function endOfDay(date: string): Date {
  const value = new Date(date);
  if (date.length <= 10) value.setUTCHours(23, 59, 59, 999);
  return value;
}

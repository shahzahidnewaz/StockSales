import { Injectable } from '@nestjs/common';
import { InvStatus, PoStatus, Prisma } from '@prisma/client';
import { toMoneyString } from '../common/money';
import { PrismaService } from '../prisma/prisma.module';
import type { DashboardQuery } from './dto/dashboard.dto';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(query: DashboardQuery) {
    const range = resolveRange(query);
    const from = range.from;
    const to = range.to;

    const [sales, refunds, purchases, inventory, lowStock, trend, topByQuantity, topByRevenue] = await Promise.all([
      this.prisma.salesInvoice.aggregate({
        where: { status: InvStatus.CONFIRMED, confirmedAt: { gte: from, lte: to } },
        _sum: { total: true },
        _count: { _all: true },
      }),
      this.prisma.salesReturn.aggregate({
        where: { processedAt: { gte: from, lte: to } },
        _sum: { refundTotal: true },
        _count: { _all: true },
      }),
      this.prisma.purchaseOrder.aggregate({
        where: { status: PoStatus.RECEIVED, receivedAt: { gte: from, lte: to } },
        _sum: { total: true },
        _count: { _all: true },
      }),
      this.prisma.product.findMany({
        where: { isActive: true },
        select: { purchasePrice: true, stockQty: true },
      }),
      this.prisma.product.findMany({
        where: { isActive: true, stockQty: { lt: this.prisma.product.fields.minStock } },
        select: { id: true, sku: true, name: true, stockQty: true, minStock: true },
      }),
      this.dailyTrend(from, to),
      this.topProducts(from, to, 'quantity'),
      this.topProducts(from, to, 'revenue'),
    ]);

    const totalSales = new Prisma.Decimal(sales._sum.total ?? 0);
    const totalRefunds = new Prisma.Decimal(refunds._sum.refundTotal ?? 0);
    const purchaseExpense = new Prisma.Decimal(purchases._sum.total ?? 0);

    const inventoryValue = inventory.reduce(
      (sum, row) => sum.add(new Prisma.Decimal(row.purchasePrice).mul(row.stockQty)),
      new Prisma.Decimal(0),
    );
    const inventoryUnits = inventory.reduce((sum, row) => sum + row.stockQty, 0);

    const sortedLowStock = lowStock
      .map((row) => ({
        productId: row.id.toString(),
        sku: row.sku,
        name: row.name,
        available: row.stockQty,
        threshold: row.minStock,
        shortfall: row.minStock - row.stockQty,
      }))
      .sort((a, b) => b.shortfall - a.shortfall);

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      totalSales: toMoneyString(totalSales),
      totalRefunds: toMoneyString(totalRefunds),
      netSales: toMoneyString(totalSales.sub(totalRefunds)),
      invoiceCount: sales._count._all,
      returnCount: refunds._count._all,
      purchaseExpense: toMoneyString(purchaseExpense),
      purchaseOrderCount: purchases._count._all,
      inventory: { units: inventoryUnits, valueAtPurchasePrice: toMoneyString(inventoryValue) },
      lowStock: { count: sortedLowStock.length, top: sortedLowStock.slice(0, 5) },
      trend,
      topByQuantity,
      topByRevenue,
    };
  }

  private async dailyTrend(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<{ day: Date; total: Prisma.Decimal }[]>`
      SELECT date_trunc('day', confirmed_at) AS day, SUM(total) AS total
      FROM sales_invoices
      WHERE status = 'CONFIRMED' AND confirmed_at BETWEEN ${from} AND ${to}
      GROUP BY 1
      ORDER BY 1
    `;

    const byDay = new Map(rows.map((row) => [row.day.toISOString().slice(0, 10), row.total]));

    const points: { date: string; total: string }[] = [];
    const cursor = new Date(from);
    cursor.setUTCHours(0, 0, 0, 0);
    const last = new Date(to);
    last.setUTCHours(0, 0, 0, 0);

    while (cursor <= last) {
      const key = cursor.toISOString().slice(0, 10);
      points.push({ date: key, total: toMoneyString(byDay.get(key) ?? 0) });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    return points;
  }

  private async topProducts(from: Date, to: Date, order: 'quantity' | 'revenue') {
    const rows = await this.prisma.$queryRaw<
      { product_id: bigint; sku: string; name: string; quantity: number; revenue: Prisma.Decimal }[]
    >`
      WITH sold AS (
        SELECT l.product_id,
               SUM(l.quantity)::int AS quantity,
               SUM(l.line_total) AS revenue
        FROM sales_invoice_lines l
        JOIN sales_invoices i ON i.id = l.invoice_id
        WHERE i.status = 'CONFIRMED' AND i.confirmed_at BETWEEN ${from} AND ${to}
        GROUP BY l.product_id
      ),
      returned AS (
        SELECT il.product_id,
               SUM(rl.quantity)::int AS quantity,
               SUM(rl.refund_amount) AS revenue
        FROM sales_return_lines rl
        JOIN sales_invoice_lines il ON il.id = rl.invoice_line_id
        JOIN sales_returns r ON r.id = rl.return_id
        WHERE r.processed_at BETWEEN ${from} AND ${to}
        GROUP BY il.product_id
      )
      SELECT p.id AS product_id,
             p.sku,
             p.name,
             (COALESCE(sold.quantity, 0) - COALESCE(returned.quantity, 0))::int AS quantity,
             (COALESCE(sold.revenue, 0) - COALESCE(returned.revenue, 0)) AS revenue
      FROM products p
      LEFT JOIN sold ON sold.product_id = p.id
      LEFT JOIN returned ON returned.product_id = p.id
      WHERE COALESCE(sold.quantity, 0) - COALESCE(returned.quantity, 0) > 0
      ORDER BY ${order === 'quantity' ? Prisma.sql`quantity DESC` : Prisma.sql`revenue DESC`}, p.name ASC
      LIMIT 5
    `;

    return rows.map((row) => ({
      productId: row.product_id.toString(),
      sku: row.sku,
      name: row.name,
      quantity: row.quantity,
      revenue: toMoneyString(row.revenue),
    }));
  }
}

function resolveRange(query: DashboardQuery): { from: Date; to: Date } {
  const to = query.to ? endOfDay(query.to) : new Date();
  const from = query.from ? startOfDay(query.from) : new Date(to.getTime() - 29 * 86_400_000);

  if (from > to) {
    return { from: to, to };
  }
  return { from, to };
}

function startOfDay(value: string): Date {
  const date = new Date(value);
  if (value.length <= 10) date.setUTCHours(0, 0, 0, 0);
  return date;
}

function endOfDay(value: string): Date {
  const date = new Date(value);
  if (value.length <= 10) date.setUTCHours(23, 59, 59, 999);
  return date;
}

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { conflict, notFound, unprocessable } from '../common/problem-details.exception';
import { toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateCustomerDto, ListCustomersQuery, UpdateCustomerDto } from './dto/customers.dto';

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListCustomersQuery) {
    const where: Prisma.CustomerWhereInput = {};
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
      ];
    }
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: [{ isWalkIn: 'desc' }, { name: 'asc' }],
        ...paginate(query.page, query.size),
      }),
      this.prisma.customer.count({ where }),
    ]);

    return pageResponse(rows.map(serialize), total, query.page, query.size);
  }

  async findOne(id: bigint) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw notFound('No customer with that id.');

    const [invoices, returns] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where: { customerId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { confirmer: { select: { id: true, fullName: true } } },
      }),
      this.prisma.salesReturn.findMany({
        where: { invoice: { customerId: id } },
        orderBy: { processedAt: 'desc' },
        take: 50,
        include: {
          invoice: { select: { id: true, invoiceNumber: true } },
          processor: { select: { id: true, fullName: true } },
        },
      }),
    ]);

    return {
      ...serialize(customer),
      invoices: invoices.map((invoice) => ({
        id: invoice.id.toString(),
        invoiceNumber: invoice.invoiceNumber,
        status: invoice.status,
        total: toMoneyString(invoice.total),
        paymentMethod: invoice.paymentMethod,
        confirmedBy: invoice.confirmer
          ? { id: invoice.confirmer.id.toString(), name: invoice.confirmer.fullName }
          : null,
        confirmedAt: invoice.confirmedAt?.toISOString() ?? null,
        createdAt: invoice.createdAt.toISOString(),
      })),
      returns: returns.map((entry) => ({
        id: entry.id.toString(),
        returnNumber: entry.returnNumber,
        invoice: { id: entry.invoice.id.toString(), invoiceNumber: entry.invoice.invoiceNumber },
        reason: entry.reason,
        refundTotal: toMoneyString(entry.refundTotal),
        processedBy: { id: entry.processor.id.toString(), name: entry.processor.fullName },
        processedAt: entry.processedAt.toISOString(),
      })),
    };
  }

  async findWalkIn() {
    const walkIn = await this.prisma.customer.findFirstOrThrow({ where: { isWalkIn: true } });
    return serialize(walkIn);
  }

  async create(dto: CreateCustomerDto, actorId: bigint) {
    if (dto.phone) await this.assertPhoneFree(dto.phone);

    const customer = await this.prisma.customer.create({
      data: {
        name: dto.name,
        phone: dto.phone ?? null,
        email: dto.email ?? null,
        address: dto.address ?? null,
      },
    });

    await this.audit.record(this.prisma, {
      entity: 'CUSTOMER',
      entityId: customer.id,
      action: 'CREATED',
      after: snapshot(customer),
      userId: actorId,
    });

    return serialize(customer);
  }

  async update(id: bigint, dto: UpdateCustomerDto, actorId: bigint) {
    const existing = await this.prisma.customer.findUnique({ where: { id } });
    if (!existing) throw notFound('No customer with that id.');

    if (existing.isWalkIn && (dto.isActive === false || dto.name !== undefined)) {
      throw unprocessable('VALIDATION_FAILED', 'The built-in walk-in customer cannot be renamed or deactivated.');
    }

    if (dto.phone && dto.phone !== existing.phone) await this.assertPhoneFree(dto.phone, id);

    const data: Prisma.CustomerUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.address !== undefined) data.address = dto.address;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.customer.update({ where: { id }, data });

    await this.audit.record(this.prisma, {
      entity: 'CUSTOMER',
      entityId: id,
      action: 'UPDATED',
      before: snapshot(existing),
      after: snapshot(updated),
      userId: actorId,
    });

    return serialize(updated);
  }

  private async assertPhoneFree(phone: string, excludeId?: bigint): Promise<void> {
    const clash = await this.prisma.customer.findFirst({
      where: { phone, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (clash) throw conflict('PHONE_TAKEN', 'Another customer already uses that phone number.');
  }
}

type CustomerRow = Prisma.CustomerGetPayload<object>;

function serialize(customer: CustomerRow) {
  return {
    id: customer.id.toString(),
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    isWalkIn: customer.isWalkIn,
    isActive: customer.isActive,
    createdAt: customer.createdAt.toISOString(),
  };
}

function snapshot(customer: CustomerRow) {
  return {
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    isActive: customer.isActive,
  };
}

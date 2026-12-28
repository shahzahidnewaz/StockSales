import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { conflict, notFound } from '../common/problem-details.exception';
import { toMoneyString } from '../common/money';
import { pageResponse, paginate } from '../common/paginated';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateSupplierDto, ListSuppliersQuery, UpdateSupplierDto } from './dto/suppliers.dto';

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListSuppliersQuery) {
    const where: Prisma.SupplierWhereInput = {};
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
        { contactPerson: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        orderBy: { name: 'asc' },
        ...paginate(query.page, query.size),
      }),
      this.prisma.supplier.count({ where }),
    ]);

    return pageResponse(rows.map(serialize), total, query.page, query.size);
  }

  async findOne(id: bigint) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        orders: {
          orderBy: { orderDate: 'desc' },
          take: 20,
          include: { _count: { select: { lines: true } } },
        },
      },
    });
    if (!supplier) throw notFound('No supplier with that id.');

    return {
      ...serialize(supplier),
      purchaseOrders: supplier.orders.map((order) => ({
        id: order.id.toString(),
        poNumber: order.poNumber,
        status: order.status,
        orderDate: order.orderDate.toISOString().slice(0, 10),
        expectedDate: order.expectedDate?.toISOString().slice(0, 10) ?? null,
        total: toMoneyString(order.total),
        lineCount: order._count.lines,
      })),
    };
  }

  async create(dto: CreateSupplierDto, actorId: bigint) {
    await this.assertPhoneFree(dto.phone);

    const supplier = await this.prisma.supplier.create({
      data: {
        name: dto.name,
        contactPerson: dto.contactPerson ?? null,
        phone: dto.phone,
        email: dto.email ?? null,
        address: dto.address ?? null,
        createdBy: actorId,
      },
    });

    await this.audit.record(this.prisma, {
      entity: 'SUPPLIER',
      entityId: supplier.id,
      action: 'CREATED',
      after: snapshot(supplier),
      userId: actorId,
    });

    return serialize(supplier);
  }

  async update(id: bigint, dto: UpdateSupplierDto, actorId: bigint) {
    const existing = await this.prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw notFound('No supplier with that id.');

    if (dto.phone && dto.phone !== existing.phone) await this.assertPhoneFree(dto.phone, id);

    const data: Prisma.SupplierUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.contactPerson !== undefined) data.contactPerson = dto.contactPerson;
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.address !== undefined) data.address = dto.address;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.supplier.update({ where: { id }, data });

    await this.audit.record(this.prisma, {
      entity: 'SUPPLIER',
      entityId: id,
      action: 'UPDATED',
      before: snapshot(existing),
      after: snapshot(updated),
      userId: actorId,
    });

    return serialize(updated);
  }

  private async assertPhoneFree(phone: string, excludeId?: bigint): Promise<void> {
    const clash = await this.prisma.supplier.findFirst({
      where: { phone, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (clash) throw conflict('PHONE_TAKEN', 'Another supplier already uses that phone number.');
  }
}

type SupplierRow = Prisma.SupplierGetPayload<object>;

function serialize(supplier: SupplierRow) {
  return {
    id: supplier.id.toString(),
    name: supplier.name,
    contactPerson: supplier.contactPerson,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    isActive: supplier.isActive,
    createdAt: supplier.createdAt.toISOString(),
  };
}

function snapshot(supplier: SupplierRow) {
  return {
    name: supplier.name,
    contactPerson: supplier.contactPerson,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    isActive: supplier.isActive,
  };
}

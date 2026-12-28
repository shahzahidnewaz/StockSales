import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { conflict, notFound } from '../common/problem-details.exception';
import { pageResponse, paginate } from '../common/paginated';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateCategoryDto, ListCategoriesQuery, UpdateCategoryDto } from './dto/categories.dto';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListCategoriesQuery) {
    const where: Prisma.CategoryWhereInput = {};
    if (query.search) where.name = { contains: query.search, mode: 'insensitive' };
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const [rows, total] = await Promise.all([
      this.prisma.category.findMany({
        where,
        orderBy: { name: 'asc' },
        include: { _count: { select: { products: true } } },
        ...paginate(query.page, query.size),
      }),
      this.prisma.category.count({ where }),
    ]);

    return pageResponse(
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        isActive: row.isActive,
        productCount: row._count.products,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      query.page,
      query.size,
    );
  }

  async findOne(id: number) {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true } } },
    });
    if (!category) throw notFound('No category with that id.');

    return {
      id: category.id,
      name: category.name,
      description: category.description,
      isActive: category.isActive,
      productCount: category._count.products,
      createdAt: category.createdAt.toISOString(),
    };
  }

  async create(dto: CreateCategoryDto, actorId: bigint) {
    await this.assertNameFree(dto.name);

    const category = await this.prisma.category.create({
      data: { name: dto.name, description: dto.description ?? null, createdBy: actorId },
    });

    await this.audit.record(this.prisma, {
      entity: 'CATEGORY',
      entityId: BigInt(category.id),
      action: 'CREATED',
      after: { name: category.name, description: category.description },
      userId: actorId,
    });

    return this.findOne(category.id);
  }

  async update(id: number, dto: UpdateCategoryDto, actorId: bigint) {
    const existing = await this.prisma.category.findUnique({ where: { id } });
    if (!existing) throw notFound('No category with that id.');

    if (dto.name && dto.name.toLowerCase() !== existing.name.toLowerCase()) {
      await this.assertNameFree(dto.name, id);
    }

    const data: Prisma.CategoryUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.category.update({ where: { id }, data });

    await this.audit.record(this.prisma, {
      entity: 'CATEGORY',
      entityId: BigInt(id),
      action: 'UPDATED',
      before: { name: existing.name, description: existing.description, isActive: existing.isActive },
      after: { name: updated.name, description: updated.description, isActive: updated.isActive },
      userId: actorId,
    });

    return this.findOne(id);
  }

  async remove(id: number, actorId: bigint) {
    const existing = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true } } },
    });
    if (!existing) throw notFound('No category with that id.');

    if (existing._count.products > 0) {
      throw conflict(
        'CATEGORY_IN_USE',
        `${existing._count.products} products use this category. Deactivate it instead of deleting.`,
      );
    }

    await this.prisma.category.delete({ where: { id } });

    await this.audit.record(this.prisma, {
      entity: 'CATEGORY',
      entityId: BigInt(id),
      action: 'DELETED',
      before: { name: existing.name, description: existing.description },
      userId: actorId,
    });
  }

  private async assertNameFree(name: string, excludeId?: number): Promise<void> {
    const clash = await this.prisma.category.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (clash) throw conflict('CATEGORY_NAME_TAKEN', 'A category with that name already exists.');
  }
}

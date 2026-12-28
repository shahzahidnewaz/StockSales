import { Injectable } from '@nestjs/common';
import { Prisma, User, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { AuthService } from '../auth/auth.service';
import { PasswordService } from '../auth/password.service';
import { conflict, notFound, unprocessable } from '../common/problem-details.exception';
import { pageResponse, paginate } from '../common/paginated';
import { PrismaService } from '../prisma/prisma.module';
import type { CreateUserDto, ListUsersQuery, ResetPasswordDto, UpdateUserDto } from './dto/users.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  async list(query: ListUsersQuery) {
    const where: Prisma.UserWhereInput = {};

    if (query.search) {
      where.OR = [
        { username: { contains: query.search, mode: 'insensitive' } },
        { fullName: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.role) where.role = query.role;
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { fullName: 'asc' },
        ...paginate(query.page, query.size),
      }),
      this.prisma.user.count({ where }),
    ]);

    return pageResponse(rows.map(serialize), total, query.page, query.size);
  }

  async findOne(id: bigint) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound('No staff account with that id.');
    return serialize(user);
  }

  async create(dto: CreateUserDto, actorId: bigint) {
    await this.assertUnique(dto.username, dto.email);

    const user = await this.prisma.user.create({
      data: {
        fullName: dto.fullName,
        username: dto.username,
        email: dto.email,
        role: dto.role,
        passwordHash: await this.passwords.hash(dto.password),
        mustResetPw: true,
      },
    });

    await this.audit.record(this.prisma, {
      entity: 'USER',
      entityId: user.id,
      action: 'CREATED',
      after: serialize(user),
      userId: actorId,
    });

    return serialize(user);
  }

  async update(id: bigint, dto: UpdateUserDto, actorId: bigint) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('No staff account with that id.');

    if (dto.email && dto.email.toLowerCase() !== existing.email.toLowerCase()) {
      await this.assertUnique(undefined, dto.email, id);
    }

    if (dto.isActive === false && existing.isActive) {
      await this.assertNotLastActiveAdmin(id);
    }

    if (dto.role && dto.role !== existing.role && existing.role === UserRole.ADMIN) {
      await this.assertNotLastActiveAdmin(id);
    }

    const data: Prisma.UserUpdateInput = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.role !== undefined) data.role = dto.role;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.password) {
      data.passwordHash = await this.passwords.hash(dto.password);
      data.mustResetPw = true;
    }

    const updated = await this.prisma.user.update({ where: { id }, data });

    await this.audit.record(this.prisma, {
      entity: 'USER',
      entityId: id,
      action: 'UPDATED',
      before: serialize(existing),
      after: serialize(updated),
      userId: actorId,
    });

    if (dto.isActive === false) {
      await this.auth.revokeAllForUser(id);
    }

    return serialize(updated);
  }

  async resetPassword(id: bigint, dto: ResetPasswordDto, actorId: bigint) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('No staff account with that id.');

    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: await this.passwords.hash(dto.password),
        mustResetPw: dto.mustResetPw ?? true,
        failedLogins: 0,
        lockedUntil: null,
      },
    });

    await this.auth.revokeAllForUser(id);

    await this.audit.record(this.prisma, {
      entity: 'USER',
      entityId: id,
      action: 'PASSWORD_RESET',
      userId: actorId,
    });
  }

  private async assertUnique(username?: string, email?: string, excludeId?: bigint): Promise<void> {
    if (username) {
      const clash = await this.prisma.user.findFirst({
        where: {
          username: { equals: username, mode: 'insensitive' },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
      });
      if (clash) throw conflict('USERNAME_TAKEN', 'That username is already taken.');
    }

    if (email) {
      const clash = await this.prisma.user.findFirst({
        where: {
          email: { equals: email, mode: 'insensitive' },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
      });
      if (clash) throw conflict('EMAIL_TAKEN', 'That email address is already registered.');
    }
  }

  private async assertNotLastActiveAdmin(id: bigint): Promise<void> {
    const remaining = await this.prisma.user.count({
      where: { role: UserRole.ADMIN, isActive: true, id: { not: id } },
    });
    if (remaining === 0) {
      throw unprocessable('VALIDATION_FAILED', 'The last active administrator cannot be removed or demoted.');
    }
  }
}

function serialize(user: User) {
  return {
    id: user.id.toString(),
    fullName: user.fullName,
    username: user.username,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    mustResetPw: user.mustResetPw,
    lockedUntil: user.lockedUntil?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

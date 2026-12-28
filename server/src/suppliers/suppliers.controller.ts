import { Body, Controller, Get, Param, ParseBigIntPipe, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import { CreateSupplierDto, ListSuppliersQuery, UpdateSupplierDto } from './dto/suppliers.dto';
import { SuppliersService } from './suppliers.service';

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  list(@Query() query: ListSuppliersQuery) {
    return this.suppliers.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.suppliers.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  create(@Body(UnprocessableValidationPipe) dto: CreateSupplierDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.suppliers.create(dto, actor.id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  update(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body(UnprocessableValidationPipe) dto: UpdateSupplierDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.suppliers.update(id, dto, actor.id);
  }
}

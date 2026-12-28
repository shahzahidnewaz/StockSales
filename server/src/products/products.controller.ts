import { Body, Controller, Get, Param, ParseBigIntPipe, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import { CreateProductDto, ListProductsQuery, UpdateProductDto } from './dto/products.dto';
import { ProductsService } from './products.service';

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query() query: ListProductsQuery) {
    return this.products.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.products.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  create(@Body(UnprocessableValidationPipe) dto: CreateProductDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.products.create(dto, actor.id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  update(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body(UnprocessableValidationPipe) dto: UpdateProductDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.products.update(id, dto, actor.id);
  }
}

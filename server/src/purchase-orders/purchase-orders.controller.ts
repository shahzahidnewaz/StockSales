import { Body, Controller, Get, HttpCode, Param, ParseBigIntPipe, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { IdempotencyKey } from '../common/idempotency-key.decorator';
import { RateLimit } from '../common/rate-limit';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import {
  CreatePurchaseOrderDto,
  ListPurchaseOrdersQuery,
  UpdatePurchaseOrderDto,
} from './dto/purchase-orders.dto';
import { PurchaseOrdersService } from './purchase-orders.service';

@Controller('purchase-orders')
@Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  list(@Query() query: ListPurchaseOrdersQuery) {
    return this.orders.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.orders.findOne(id);
  }

  @Post()
  create(@Body(UnprocessableValidationPipe) dto: CreatePurchaseOrderDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.orders.create(dto, actor.id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body(UnprocessableValidationPipe) dto: UpdatePurchaseOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.orders.update(id, dto, actor.id);
  }

  @Post(':id/order')
  @HttpCode(200)
  placeOrder(@Param('id', ParseBigIntPipe) id: bigint, @CurrentUser() actor: AuthenticatedUser) {
    return this.orders.placeOrder(id, actor.id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseBigIntPipe) id: bigint, @CurrentUser() actor: AuthenticatedUser) {
    return this.orders.cancel(id, actor.id);
  }

  @Post(':id/receive')
  @HttpCode(200)
  @RateLimit('STOCK_RATE_LIMIT_PER_MINUTE')
  receive(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() actor: AuthenticatedUser,
    @IdempotencyKey() key: string,
  ) {
    return this.orders.receive(id, actor.id, key);
  }
}

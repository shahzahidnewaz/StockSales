import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { IdempotencyKey } from '../common/idempotency-key.decorator';
import { RateLimit } from '../common/rate-limit';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import { CreateAdjustmentDto, ListMovementsQuery, ListStockQuery } from './dto/inventory.dto';
import { InventoryService } from './inventory.service';

@Controller()
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('stock')
  listStock(@Query() query: ListStockQuery) {
    return this.inventory.listStock(query);
  }

  @Get('stock/low')
  listLowStock() {
    return this.inventory.listLowStock();
  }

  @Get('stock-movements')
  @Roles(UserRole.ADMIN)
  listMovements(@Query() query: ListMovementsQuery) {
    return this.inventory.listMovements(query);
  }

  @Post('stock-adjustments')
  @Roles(UserRole.ADMIN)
  @RateLimit('STOCK_RATE_LIMIT_PER_MINUTE')
  adjust(
    @Body(UnprocessableValidationPipe) dto: CreateAdjustmentDto,
    @CurrentUser() actor: AuthenticatedUser,
    @IdempotencyKey() key: string,
  ) {
    return this.inventory.adjust(dto, actor.id, key);
  }
}

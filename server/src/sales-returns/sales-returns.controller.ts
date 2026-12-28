import { Body, Controller, Get, Param, ParseBigIntPipe, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { IdempotencyKey } from '../common/idempotency-key.decorator';
import { RateLimit } from '../common/rate-limit';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import { CreateReturnDto, ListReturnsQuery } from './dto/sales-returns.dto';
import { SalesReturnsService } from './sales-returns.service';

@Controller('sales-returns')
@Roles(UserRole.ADMIN, UserRole.SALES_STAFF)
export class SalesReturnsController {
  constructor(private readonly returns: SalesReturnsService) {}

  @Get()
  list(@Query() query: ListReturnsQuery) {
    return this.returns.list(query);
  }

  @Get('returnable/:invoiceId')
  returnable(@Param('invoiceId', ParseBigIntPipe) invoiceId: bigint) {
    return this.returns.returnable(invoiceId);
  }

  @Get(':id')
  findOne(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.returns.findOne(id);
  }

  @Post()
  @RateLimit('STOCK_RATE_LIMIT_PER_MINUTE')
  create(
    @Body(UnprocessableValidationPipe) dto: CreateReturnDto,
    @CurrentUser() actor: AuthenticatedUser,
    @IdempotencyKey() key: string,
  ) {
    return this.returns.create(dto, actor.id, key);
  }
}

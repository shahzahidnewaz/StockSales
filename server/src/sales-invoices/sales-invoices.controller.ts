import { Body, Controller, Delete, Get, HttpCode, Param, ParseBigIntPipe, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { IdempotencyKey } from '../common/idempotency-key.decorator';
import { RateLimit } from '../common/rate-limit';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import {
  ConfirmInvoiceDto,
  CreateInvoiceDto,
  ListInvoicesQuery,
  UpdateInvoiceDto,
} from './dto/sales-invoices.dto';
import { SalesInvoicesService } from './sales-invoices.service';

@Controller('sales-invoices')
@Roles(UserRole.ADMIN, UserRole.SALES_STAFF)
export class SalesInvoicesController {
  constructor(private readonly invoices: SalesInvoicesService) {}

  @Get()
  list(@Query() query: ListInvoicesQuery) {
    return this.invoices.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.invoices.findOne(id);
  }

  @Get(':id/print')
  print(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.invoices.printView(id);
  }

  @Post()
  create(@Body(UnprocessableValidationPipe) dto: CreateInvoiceDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.invoices.create(dto, actor.id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body(UnprocessableValidationPipe) dto: UpdateInvoiceDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.invoices.update(id, dto, actor.id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseBigIntPipe) id: bigint, @CurrentUser() actor: AuthenticatedUser) {
    return this.invoices.cancel(id, actor.id);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RateLimit('STOCK_RATE_LIMIT_PER_MINUTE')
  confirm(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body(UnprocessableValidationPipe) dto: ConfirmInvoiceDto,
    @CurrentUser() actor: AuthenticatedUser,
    @IdempotencyKey() key: string,
  ) {
    return this.invoices.confirm(id, dto, actor.id, key);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseBigIntPipe) id: bigint, @CurrentUser() actor: AuthenticatedUser) {
    return this.invoices.cancel(id, actor.id);
  }
}

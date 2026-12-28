import { Body, Controller, Get, Param, ParseBigIntPipe, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import { CustomersService } from './customers.service';
import { CreateCustomerDto, ListCustomersQuery, UpdateCustomerDto } from './dto/customers.dto';

@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(@Query() query: ListCustomersQuery) {
    return this.customers.list(query);
  }

  @Get('walk-in')
  walkIn() {
    return this.customers.findWalkIn();
  }

  @Get(':id')
  findOne(@Param('id', ParseBigIntPipe) id: bigint) {
    return this.customers.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.SALES_STAFF)
  create(@Body(UnprocessableValidationPipe) dto: CreateCustomerDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.customers.create(dto, actor.id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.SALES_STAFF)
  update(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body(UnprocessableValidationPipe) dto: UpdateCustomerDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.customers.update(id, dto, actor.id);
  }
}

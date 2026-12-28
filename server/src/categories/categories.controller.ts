import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { UnprocessableValidationPipe } from '../common/validation.pipe';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto, ListCategoriesQuery, UpdateCategoryDto } from './dto/categories.dto';

@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Query() query: ListCategoriesQuery) {
    return this.categories.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.categories.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  create(@Body(UnprocessableValidationPipe) dto: CreateCategoryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.categories.create(dto, actor.id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(UnprocessableValidationPipe) dto: UpdateCategoryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.categories.update(id, dto, actor.id);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN, UserRole.STORE_STAFF)
  @HttpCode(204)
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() actor: AuthenticatedUser) {
    return this.categories.remove(id, actor.id);
  }
}

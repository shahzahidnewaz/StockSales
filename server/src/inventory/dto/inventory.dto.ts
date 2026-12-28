import { AdjReason, MoveType } from '@prisma/client';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PaginationQuery } from '../../common/paginated';
import { ToInt, Trim } from '../../common/transforms';

export class ListStockQuery extends PaginationQuery {
  @IsOptional()
  @IsString()
  @Trim()
  @MaxLength(80)
  search?: string;

  @IsOptional()
  @ToInt()
  @IsInt()
  categoryId?: number;

  @IsOptional()
  @IsString()
  @Trim()
  lowStock?: string;
}

export class ListMovementsQuery extends PaginationQuery {
  @IsOptional()
  @ToInt()
  @IsInt()
  productId?: number;

  @IsOptional()
  @IsEnum(MoveType)
  type?: MoveType;

  @IsOptional()
  @ToInt()
  @IsInt()
  userId?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class CreateAdjustmentDto {
  @IsInt()
  productId!: number;

  @IsInt()
  @Min(-1_000_000)
  @Max(1_000_000)
  quantity!: number;

  @IsEnum(AdjReason)
  reason!: AdjReason;

  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(255)
  note!: string;
}

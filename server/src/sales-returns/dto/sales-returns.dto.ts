import { ItemCondition } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQuery } from '../../common/paginated';
import { ToInt, Trim } from '../../common/transforms';

export class ReturnLineDto {
  @IsInt()
  invoiceLineId!: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;

  @IsEnum(ItemCondition)
  condition!: ItemCondition;
}

export class CreateReturnDto {
  @IsInt()
  invoiceId!: number;

  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(255)
  reason!: string;

  @IsArray()
  @ArrayMinSize(1)
  @Type(() => ReturnLineDto)
  @ValidateNested({ each: true })
  lines!: ReturnLineDto[];
}

export class ListReturnsQuery extends PaginationQuery {
  @IsOptional()
  @ToInt()
  @IsInt()
  invoiceId?: number;

  @IsOptional()
  @ToInt()
  @IsInt()
  customerId?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

import { PoStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQuery } from '../../common/paginated';
import { ToInt } from '../../common/transforms';

export class PurchaseOrderLineDto {
  @IsInt()
  productId!: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;

  @IsString()
  unitCost!: string;
}

export class CreatePurchaseOrderDto {
  @IsInt()
  supplierId!: number;

  @IsDateString()
  orderDate!: string;

  @IsOptional()
  @IsDateString()
  expectedDate?: string;

  @IsArray()
  @ArrayMinSize(1)
  @Type(() => PurchaseOrderLineDto)
  @ValidateNested({ each: true })
  lines!: PurchaseOrderLineDto[];
}

export class UpdatePurchaseOrderDto {
  @IsOptional()
  @IsInt()
  supplierId?: number;

  @IsOptional()
  @IsDateString()
  orderDate?: string;

  @IsOptional()
  @IsDateString()
  expectedDate?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @Type(() => PurchaseOrderLineDto)
  @ValidateNested({ each: true })
  lines?: PurchaseOrderLineDto[];
}

export class ListPurchaseOrdersQuery extends PaginationQuery {
  @IsOptional()
  @ToInt()
  @IsInt()
  supplierId?: number;

  @IsOptional()
  @IsEnum(PoStatus)
  status?: PoStatus;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

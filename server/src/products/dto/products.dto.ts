import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PaginationQuery } from '../../common/paginated';
import { ToBoolean, ToInt, Trim } from '../../common/transforms';

export class ListProductsQuery extends PaginationQuery {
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
  @ToBoolean()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  lowStock?: boolean;
}

export class CreateProductDto {
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(40)
  sku!: string;

  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ToInt()
  @IsInt()
  categoryId!: number;

  @IsString()
  purchasePrice!: string;

  @IsString()
  sellingPrice!: string;

  @ToInt()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  minStock!: number;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(40)
  sku?: string;

  @IsOptional()
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @ToInt()
  @IsInt()
  categoryId?: number;

  @IsOptional()
  @IsString()
  purchasePrice?: string;

  @IsOptional()
  @IsString()
  sellingPrice?: string;

  @IsOptional()
  @ToInt()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  minStock?: number;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  isActive?: boolean;
}

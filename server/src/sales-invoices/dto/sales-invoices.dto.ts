import { InvStatus, PayMethod } from '@prisma/client';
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

export class InvoiceLineDto {
  @IsInt()
  productId!: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;
}

export class CreateInvoiceDto {
  @IsOptional()
  @IsInt()
  customerId?: number;

  @IsArray()
  @ArrayMinSize(1)
  @Type(() => InvoiceLineDto)
  @ValidateNested({ each: true })
  lines!: InvoiceLineDto[];
}

export class UpdateInvoiceDto {
  @IsOptional()
  @IsInt()
  customerId?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @Type(() => InvoiceLineDto)
  @ValidateNested({ each: true })
  lines?: InvoiceLineDto[];
}

export class ConfirmInvoiceDto {
  @IsEnum(PayMethod)
  paymentMethod!: PayMethod;

  @IsOptional()
  @IsString()
  expectedTotal?: string;
}

export class ListInvoicesQuery extends PaginationQuery {
  @IsOptional()
  @IsEnum(InvStatus)
  status?: InvStatus;

  @IsOptional()
  @ToInt()
  @IsInt()
  customerId?: number;

  @IsOptional()
  @ToInt()
  @IsInt()
  createdBy?: number;

  @IsOptional()
  @ToInt()
  @IsInt()
  productId?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

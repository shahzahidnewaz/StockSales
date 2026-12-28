import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/paginated';
import { ToBoolean, ToNull, Trim } from '../../common/transforms';

export const PHONE_PATTERN = /^01[3-9][0-9]{8}$/;

export class ListSuppliersQuery extends PaginationQuery {
  @IsOptional()
  @IsString()
  @Trim()
  @MaxLength(80)
  search?: string;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSupplierDto {
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @Trim()
  @ToNull()
  @MaxLength(120)
  contactPerson?: string | null;

  @IsString()
  @Trim()
  @Matches(PHONE_PATTERN, { message: 'phone must be an 11-digit BD mobile number' })
  phone!: string;

  @IsOptional()
  @IsEmail()
  @Trim()
  @ToNull()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsString()
  @Trim()
  @ToNull()
  @MaxLength(255)
  address?: string | null;
}

export class UpdateSupplierDto {
  @IsOptional()
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @Trim()
  @ToNull()
  @MaxLength(120)
  contactPerson?: string | null;

  @IsOptional()
  @IsString()
  @Trim()
  @Matches(PHONE_PATTERN, { message: 'phone must be an 11-digit BD mobile number' })
  phone?: string;

  @IsOptional()
  @IsEmail()
  @Trim()
  @ToNull()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsString()
  @Trim()
  @ToNull()
  @MaxLength(255)
  address?: string | null;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  isActive?: boolean;
}

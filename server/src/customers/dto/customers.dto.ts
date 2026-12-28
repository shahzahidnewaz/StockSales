import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/paginated';
import { ToBoolean, ToNull, Trim } from '../../common/transforms';
import { PHONE_PATTERN } from '../../suppliers/dto/suppliers.dto';

export class ListCustomersQuery extends PaginationQuery {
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

export class CreateCustomerDto {
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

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
}

export class UpdateCustomerDto {
  @IsOptional()
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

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

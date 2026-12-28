import { UserRole } from '@prisma/client';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ToBoolean, ToNull, Trim } from '../../common/transforms';
import { PaginationQuery } from '../../common/paginated';

export class ListUsersQuery extends PaginationQuery {
  @IsOptional()
  @IsString()
  @Trim()
  @MaxLength(80)
  search?: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateUserDto {
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  fullName!: string;

  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(40)
  username!: string;

  @IsEmail()
  @Trim()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsEnum(UserRole)
  role!: UserRole;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  @Trim()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password?: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  mustResetPw?: boolean;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Trim()
  @IsNotEmpty()
  @MaxLength(120)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  @ToNull()
  @MaxLength(254)
  email?: string | null;
}

import { IsDateString, IsOptional } from 'class-validator';

export class DashboardQuery {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ToInt } from './transforms';

export class PaginationQuery {
  @IsOptional()
  @ToInt()
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @ToInt()
  @IsInt()
  @Min(1)
  @Max(100)
  size = 20;
}

export function paginate(page: number, size: number) {
  return { skip: (page - 1) * size, take: size };
}

export function pageResponse<T>(items: T[], total: number, page: number, size: number) {
  return { items, page, size, total, totalPages: Math.max(1, Math.ceil(total / size)) };
}

import { plainToInstance } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsString, Max, Min, MinLength, validateSync } from 'class-validator';

export class EnvConfig {
  @IsString()
  NODE_ENV = 'development';

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT = 3000;

  @IsString()
  @IsNotEmpty()
  CORS_ORIGIN = 'http://localhost:5173';

  @IsString()
  @IsNotEmpty()
  DATABASE_URL!: string;

  @IsString()
  @IsNotEmpty()
  DIRECT_DATABASE_URL!: string;

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET!: string;

  @IsString()
  JWT_ACCESS_TTL = '15m';

  @IsInt()
  @Min(1)
  @Max(24)
  JWT_REFRESH_TTL_HOURS = 8;

  @IsInt()
  @Min(19456)
  ARGON2_MEMORY_KIB = 19456;

  @IsInt()
  @Min(2)
  ARGON2_ITERATIONS = 2;

  @IsInt()
  @Min(1)
  ARGON2_PARALLELISM = 1;

  @IsInt()
  @Min(1)
  LOGIN_MAX_FAILURES = 5;

  @IsInt()
  @Min(1)
  LOGIN_WINDOW_MINUTES = 15;

  @IsInt()
  @Min(1)
  LOGIN_RATE_LIMIT_PER_MINUTE = 10;

  @IsInt()
  @Min(1)
  STOCK_RATE_LIMIT_PER_MINUTE = 60;

  @IsBoolean()
  COOKIE_SECURE = false;

  @IsString()
  @IsNotEmpty()
  STORE_NAME = 'StockSales';

  @IsString()
  STORE_ADDRESS = '';

  @IsString()
  STORE_PHONE = '';
}

export function validateEnv(raw: Record<string, unknown>): EnvConfig {
  const parsed = plainToInstance(EnvConfig, {
    ...raw,
    PORT: toInt(raw.PORT, 3000),
    JWT_REFRESH_TTL_HOURS: toInt(raw.JWT_REFRESH_TTL_HOURS, 8),
    ARGON2_MEMORY_KIB: toInt(raw.ARGON2_MEMORY_KIB, 19456),
    ARGON2_ITERATIONS: toInt(raw.ARGON2_ITERATIONS, 2),
    ARGON2_PARALLELISM: toInt(raw.ARGON2_PARALLELISM, 1),
    LOGIN_MAX_FAILURES: toInt(raw.LOGIN_MAX_FAILURES, 5),
    LOGIN_WINDOW_MINUTES: toInt(raw.LOGIN_WINDOW_MINUTES, 15),
    LOGIN_RATE_LIMIT_PER_MINUTE: toInt(raw.LOGIN_RATE_LIMIT_PER_MINUTE, 10),
    STOCK_RATE_LIMIT_PER_MINUTE: toInt(raw.STOCK_RATE_LIMIT_PER_MINUTE, 60),
    COOKIE_SECURE: toBool(raw.COOKIE_SECURE, false),
  });

  const errors = validateSync(parsed, { skipMissingProperties: false });
  if (errors.length > 0) {
    const detail = errors
      .map((error) => `${error.property}: ${Object.values(error.constraints ?? {}).join(', ')}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${detail}`);
  }

  return parsed;
}

function toInt(value: unknown, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : Number.NaN;
}

function toBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value === 'true' || value === true;
}

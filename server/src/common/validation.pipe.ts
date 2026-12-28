import { ValidationError, ValidationPipe } from '@nestjs/common';
import { unprocessable } from './problem-details.exception';

export function fieldErrors(errors: ValidationError[], parent = ''): { field: string; message: string }[] {
  const result: { field: string; message: string }[] = [];

  for (const error of errors) {
    const path = parent ? `${parent}.${error.property}` : error.property;

    if (error.constraints) {
      result.push({
        field: path,
        message: Object.values(error.constraints)[0] ?? 'is invalid',
      });
    }

    if (error.children?.length) {
      result.push(...fieldErrors(error.children, path));
    }
  }

  return result;
}

export const StrictValidationPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

export const UnprocessableValidationPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  exceptionFactory: (errors: ValidationError[]) =>
    unprocessable('VALIDATION_FAILED', 'One or more fields are invalid.', fieldErrors(errors)),
});

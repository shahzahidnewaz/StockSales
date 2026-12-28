import { HttpException } from '@nestjs/common';

export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'IDEMPOTENCY_KEY_REQUIRED'
  | 'CURRENT_PASSWORD_WRONG'
  | 'UNAUTHENTICATED'
  | 'INVALID_CREDENTIALS'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'USERNAME_TAKEN'
  | 'EMAIL_TAKEN'
  | 'SKU_TAKEN'
  | 'CATEGORY_NAME_TAKEN'
  | 'PHONE_TAKEN'
  | 'CATEGORY_IN_USE'
  | 'INVALID_TRANSITION'
  | 'ALREADY_RECEIVED'
  | 'INVOICE_LOCKED'
  | 'PRICE_CHANGED'
  | 'TOTAL_MISMATCH'
  | 'INSUFFICIENT_STOCK'
  | 'RETURN_EXCEEDS_SOLD'
  | 'PRODUCT_INACTIVE'
  | 'SUPPLIER_INACTIVE'
  | 'CUSTOMER_INACTIVE'
  | 'SKU_LOCKED'
  | 'REASON_DIRECTION'
  | 'REASON_REQUIRED'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'IDEMPOTENCY_KEY_IN_FLIGHT'
  | 'RATE_LIMITED'
  | 'TEMPORARILY_LOCKED'
  | 'PASSWORD_RESET_REQUIRED'
  | 'INTERNAL_ERROR';

const TITLES: Record<number, string> = {
  400: 'Bad request',
  401: 'Unauthenticated',
  403: 'Forbidden',
  404: 'Not found',
  409: 'Conflict',
  422: 'Unprocessable content',
  429: 'Too many requests',
  500: 'Internal server error',
  503: 'Service unavailable',
};

const CODE_TITLES: Partial<Record<ErrorCode, string>> = {
  INSUFFICIENT_STOCK: 'Not enough stock',
  RETURN_EXCEEDS_SOLD: 'Return exceeds the quantity sold',
  VALIDATION_FAILED: 'Validation failed',
  IDEMPOTENCY_KEY_REQUIRED: 'Idempotency key required',
  IDEMPOTENCY_KEY_REUSED: 'Idempotency key reused',
  CURRENT_PASSWORD_WRONG: 'Current password is wrong',
  INVALID_CREDENTIALS: 'Invalid username or password',
  UNAUTHENTICATED: 'Unauthenticated',
  FORBIDDEN_ROLE: 'Forbidden',
  NOT_FOUND: 'Not found',
  USERNAME_TAKEN: 'Username taken',
  EMAIL_TAKEN: 'Email taken',
  SKU_TAKEN: 'SKU taken',
  SKU_LOCKED: 'SKU is locked',
  CATEGORY_NAME_TAKEN: 'Category name taken',
  CATEGORY_IN_USE: 'Category is in use',
  PHONE_TAKEN: 'Phone number taken',
  INVALID_TRANSITION: 'Invalid status change',
  ALREADY_RECEIVED: 'Already received',
  INVOICE_LOCKED: 'Invoice is locked',
  PRICE_CHANGED: 'Price changed',
  PRODUCT_INACTIVE: 'Product is inactive',
  SUPPLIER_INACTIVE: 'Supplier is inactive',
  CUSTOMER_INACTIVE: 'Customer is inactive',
  REASON_DIRECTION: 'Adjustment reason does not allow this direction',
  RATE_LIMITED: 'Too many requests',
  TEMPORARILY_LOCKED: 'Account temporarily locked',
  PASSWORD_RESET_REQUIRED: 'Password change required',
  INTERNAL_ERROR: 'Internal server error',
};

export interface FieldError {
  field: string;
  message: string;
  [key: string]: unknown;
}

export class ProblemDetailsException extends HttpException {
  readonly code: ErrorCode;
  readonly detail: string;
  readonly errors?: FieldError[];
  readonly title: string;
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    code: ErrorCode,
    detail: string,
    options?: { errors?: FieldError[]; retryAfterSeconds?: number },
  ) {
    super({ status, code, detail }, status);
    this.code = code;
    this.detail = detail;
    this.errors = options?.errors;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.title = CODE_TITLES[code] ?? TITLES[status] ?? 'Error';
  }

  toBody(requestId: string) {
    return {
      type: `https://stocksales.local/errors/${this.code.toLowerCase().replace(/_/g, '-')}`,
      title: this.title,
      status: this.getStatus(),
      code: this.code,
      detail: this.detail,
      ...(this.errors && this.errors.length > 0 ? { errors: this.errors } : {}),
      requestId,
    };
  }
}

export function badRequest(code: ErrorCode, detail: string, errors?: FieldError[]) {
  return new ProblemDetailsException(400, code, detail, { errors });
}

export function unauthorized(code: ErrorCode, detail: string) {
  return new ProblemDetailsException(401, code, detail);
}

export function forbidden(code: ErrorCode, detail: string) {
  return new ProblemDetailsException(403, code, detail);
}

export function notFound(detail: string) {
  return new ProblemDetailsException(404, 'NOT_FOUND', detail);
}

export function conflict(code: ErrorCode, detail: string, errors?: FieldError[]) {
  return new ProblemDetailsException(409, code, detail, { errors });
}

export function unprocessable(code: ErrorCode, detail: string, errors?: FieldError[]) {
  return new ProblemDetailsException(422, code, detail, { errors });
}

export function tooManyRequests(code: ErrorCode, detail: string, retryAfterSeconds?: number) {
  return new ProblemDetailsException(429, code, detail, { retryAfterSeconds });
}

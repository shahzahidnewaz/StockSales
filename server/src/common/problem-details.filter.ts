import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ProblemDetailsException, type FieldError } from './problem-details.exception';

interface ValidationPayload {
  message?: string | string[];
  error?: string;
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();
    const requestId = request.id ?? 'unknown';

    if (exception instanceof ProblemDetailsException) {
      if (exception.retryAfterSeconds !== undefined) {
        response.setHeader('Retry-After', String(exception.retryAfterSeconds));
      }
      response
        .status(exception.getStatus())
        .type('application/problem+json')
        .json(exception.toBody(requestId));
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const { code, title, detail, errors } = this.describe(exception, status);
      response
        .status(status)
        .type('application/problem+json')
        .json({
          type: `https://stocksales.local/errors/${code.toLowerCase().replace(/_/g, '-')}`,
          title,
          status,
          code,
          detail,
          ...(errors ? { errors } : {}),
          requestId,
        });
      return;
    }

    this.logger.error(
      `Unhandled error on ${request.method} ${request.url}`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).type('application/problem+json').json({
      type: 'https://stocksales.local/errors/internal-error',
      title: 'Internal server error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      detail: 'The request could not be completed.',
      requestId,
    });
  }

  private describe(
    exception: HttpException,
    status: number,
  ): { code: string; title: string; detail: string; errors?: FieldError[] } {
    const payload = exception.getResponse();

    if (status === HttpStatus.BAD_REQUEST && typeof payload === 'object' && payload !== null) {
      const messages = (payload as ValidationPayload).message;
      if (Array.isArray(messages)) {
        const errors = messages.map((message) => {
          const field = message.split(' ')[0] ?? 'body';
          return { field, message };
        });
        return {
          code: 'VALIDATION_FAILED',
          title: 'Bad request',
          detail: 'One or more fields are invalid.',
          errors,
        };
      }
    }

    const detail = typeof payload === 'string' ? payload : undefined;

    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return { code: 'VALIDATION_FAILED', title: 'Bad request', detail: detail ?? 'The request is not valid.' };
      case HttpStatus.UNAUTHORIZED:
        return { code: 'UNAUTHENTICATED', title: 'Unauthenticated', detail: detail ?? 'Sign in to continue.' };
      case HttpStatus.FORBIDDEN:
        return { code: 'FORBIDDEN_ROLE', title: 'Forbidden', detail: detail ?? 'You do not have permission for this action.' };
      case HttpStatus.NOT_FOUND:
        return { code: 'NOT_FOUND', title: 'Not found', detail: detail ?? 'The resource does not exist.' };
      case HttpStatus.CONFLICT:
        return { code: 'INVALID_TRANSITION', title: 'Conflict', detail: detail ?? 'The request conflicts with the current state.' };
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return { code: 'VALIDATION_FAILED', title: 'Unprocessable content', detail: detail ?? 'The request could not be processed.' };
      case HttpStatus.TOO_MANY_REQUESTS:
        return { code: 'RATE_LIMITED', title: 'Too many requests', detail: detail ?? 'Slow down and try again.' };
      default:
        return { code: 'INTERNAL_ERROR', title: 'Internal server error', detail: 'The request could not be completed.' };
    }
  }
}

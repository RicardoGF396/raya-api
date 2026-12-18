import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger.js';
import { isProduction } from '../config/env.js';
import { errorMessages, type ErrorCode } from '../i18n/error-messages.js';

/// Every failure the API answers with is an AppError. Messages reach the user in Spanish.
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(code: ErrorCode, status: number, message?: string, details?: unknown) {
    super(message ?? errorMessages[code]);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  static badRequest(message?: string, details?: unknown) {
    return new AppError('bad_request', 400, message, details);
  }
  static unauthorized(message?: string) {
    return new AppError('unauthorized', 401, message);
  }
  static forbidden(message?: string) {
    return new AppError('forbidden', 403, message);
  }
  static notFound(message?: string) {
    return new AppError('not_found', 404, message);
  }
  static conflict(code: ErrorCode = 'conflict', message?: string) {
    return new AppError(code, 409, message);
  }
  static unprocessable(code: ErrorCode, message?: string, details?: unknown) {
    return new AppError(code, 422, message, details);
  }
  static internal(message?: string) {
    return new AppError('internal_error', 500, message);
  }
}

export interface ErrorBody {
  error: { code: ErrorCode; message: string; details?: unknown };
}

export function notFoundHandler(req: Request, res: Response<ErrorBody>) {
  res.status(404).json({
    error: { code: 'not_found', message: `No existe la ruta ${req.method} ${req.path}.` },
  });
}

 
export function errorHandler(err: unknown, req: Request, res: Response<ErrorBody>, _next: NextFunction) {
  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    res.status(422).json({
      error: { code: 'validation_error', message: errorMessages.validation_error, details },
    });
    return;
  }

  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err, path: req.path }, 'request failed');
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }

  logger.error({ err, path: req.path }, 'unhandled error');
  res.status(500).json({
    error: {
      code: 'internal_error',
      message: errorMessages.internal_error,
      ...(isProduction ? {} : { details: err instanceof Error ? err.message : String(err) }),
    },
  });
}

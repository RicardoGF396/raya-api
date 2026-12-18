import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodTypeAny, z } from 'zod';

/// Express 5 forwards rejected promises, but wrapping keeps the type narrow and explicit.
export function asyncHandler<T extends RequestHandler>(handler: T): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/// Validation lives at the edge of every route; services receive parsed data only.
export function validate<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  return schema.parse(value);
}

export function ok<T>(res: Response, data: T, status = 200) {
  res.status(status).json({ data });
}

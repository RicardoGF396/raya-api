import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

export interface AuthUser {
  id: string;
  email?: string;
  role?: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/// Supabase signs with a rotating key pair; the public keys come from the project's JWKS.
const jwksUrl = env.SUPABASE_JWKS_URL ?? `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
const jwks = createRemoteJWKSet(new URL(jwksUrl));

function bearerToken(req: Request): string | undefined {
  const header = req.header('authorization');
  if (!header?.toLowerCase().startsWith('bearer ')) return undefined;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : undefined;
}

async function verifySupabaseJwt(token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, jwks);
  return payload;
}

/// Admin session (Normis). Every route requires it unless it is an on-site capture route.
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = bearerToken(req);
    if (!token) throw AppError.unauthorized();

    const payload = await verifySupabaseJwt(token);
    if (!payload.sub) throw new AppError('invalid_token', 401);

    req.user = {
      id: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      role: typeof payload.role === 'string' ? payload.role : undefined,
    };
    next();
  } catch (error) {
    next(error instanceof AppError ? error : new AppError('invalid_token', 401));
  }
}

/// Reads the session when present but never rejects. Used by /health.
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (!token) return next();
  try {
    const payload = await verifySupabaseJwt(token);
    if (payload.sub) {
      req.user = {
        id: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : undefined,
        role: typeof payload.role === 'string' ? payload.role : undefined,
      };
    }
  } catch {
    // An invalid token is simply no session here.
  }
  next();
}

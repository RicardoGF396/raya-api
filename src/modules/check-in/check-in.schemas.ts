import { z } from 'zod';
import { MAX_SIGNATURE_BYTES } from './domain/signature.js';

// ------------------------------------------------------------------ links (administration)

const siteRef = z.object({ id: z.string(), name: z.string() });

export const accessLinkSchema = z.object({
  id: z.string(),
  holderName: z.string(),
  role: z.enum(['foreman', 'supervisor']),
  active: z.boolean(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  sites: z.array(siteRef),
});

export const createAccessLinkSchema = z.object({
  holderName: z.string().trim().min(2).max(120),
  role: z.enum(['foreman', 'supervisor']),
  siteIds: z.array(z.string().uuid()).min(1).max(50),
});

export const createdAccessLinkSchema = z.object({
  link: accessLinkSchema,
  token: z.string().describe('Se muestra una sola vez; en la base solo queda su hash.'),
});

export const accessLinkPath = z.object({ id: z.string().uuid() });

// ------------------------------------------------------------------ capture (link token)

export const todayQuerySchema = z.object({ siteId: z.string().uuid().optional() });

export const checkInPersonSchema = z.object({
  payLineId: z.string(),
  workerName: z.string(),
  alias: z.string().nullable(),
  position: z.string(),
  status: z.enum(['none', 'in', 'out']),
  inAt: z.string().nullable(),
  outAt: z.string().nullable(),
  addedOnSite: z.boolean(),
});

export const checkInTodaySchema = z.object({
  holderName: z.string(),
  role: z.enum(['foreman', 'supervisor']),
  date: z.string(),
  sites: z.array(siteRef),
  site: siteRef.nullable(),
  people: z.array(checkInPersonSchema),
});

// Base64 grows a third; the data-URL prefix and a little slack on top.
const MAX_SIGNATURE_CHARS = Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 64;

export const punchSchema = z.object({
  siteId: z.string().uuid(),
  payLineId: z.string().uuid(),
  signature: z.string().min(1).max(MAX_SIGNATURE_CHARS).describe('PNG en base64, de 50 KB como máximo.'),
});

export const punchResultSchema = z.object({
  person: checkInPersonSchema,
  dayValue: z.number().nullable(),
  recorded: z.boolean(),
});

export const checkInSearchQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });

export const checkInSearchHitSchema = z.object({
  payLineId: z.string(),
  workerName: z.string(),
  alias: z.string().nullable(),
  position: z.string(),
});

// ------------------------------------------------------------------ signatures in the matrix

export const punchPath = z.object({ id: z.string().uuid() });
export const signatureUrlSchema = z.object({ url: z.string(), expiresInSeconds: z.number() });

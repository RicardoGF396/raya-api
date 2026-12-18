import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

/// Service role client. It never reaches the browser: only the API holds this key.
let client: SupabaseClient | undefined;

export function supabaseAdmin(): SupabaseClient {
  client ??= createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/// Signatures live in a private bucket; they are only ever read through a signed URL.
export async function uploadSignature(path: string, png: Buffer): Promise<string> {
  const { error } = await supabaseAdmin()
    .storage.from(env.SIGNATURES_BUCKET)
    .upload(path, png, { contentType: 'image/png', upsert: false });
  if (error) throw new Error(`Signature upload failed: ${error.message}`);
  return path;
}

export async function signedSignatureUrl(path: string, expiresInSeconds = 300): Promise<string> {
  const { data, error } = await supabaseAdmin()
    .storage.from(env.SIGNATURES_BUCKET)
    .createSignedUrl(path, expiresInSeconds);
  if (error || !data) throw new Error(`Signed URL failed: ${error?.message ?? 'unknown error'}`);
  return data.signedUrl;
}

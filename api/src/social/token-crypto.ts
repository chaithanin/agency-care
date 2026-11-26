import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

// AES-256-GCM encryption for OAuth tokens at rest. The key comes from the SOCIAL_TOKEN_KEY
// secret (Secret Manager). Ciphertext format: base64( iv(12) | authTag(16) | ciphertext ).
//
// SECURITY RULES (enforced by convention + tests):
//  - Plaintext tokens exist only in-memory, just-in-time for a provider call.
//  - Ciphertext is what lands in social_accounts.token_cipher / refresh_cipher.
//  - Tokens are NEVER returned to the frontend and NEVER logged (see redact()).
//  - If SOCIAL_TOKEN_KEY is unset (dev), a deterministic dev key is derived so mock mode works,
//    but a warning is logged and real tokens should never be stored under it.

const IV_LEN = 12;
const TAG_LEN = 16;

function keyFromEnv(): Buffer {
  return keyFrom(process.env.SOCIAL_TOKEN_KEY);
}

/** A 32-byte key from a configured value; below 16 characters, the dev-only derived key. */
function keyFrom(raw: string | undefined): Buffer {
  if (raw && raw.length >= 16) {
    // Accept either a 32-byte base64 key or any passphrase → hash to 32 bytes.
    try {
      const b = Buffer.from(raw, 'base64');
      if (b.length === 32) return b;
    } catch { /* fall through */ }
    return createHash('sha256').update(raw).digest();
  }
  // Dev fallback — NOT for real tokens.
  return createHash('sha256').update('agency-care-social-dev-key').digest();
}

export function isTokenKeyConfigured(): boolean {
  return !!process.env.SOCIAL_TOKEN_KEY && process.env.SOCIAL_TOKEN_KEY.length >= 16;
}

export function encryptToken(plain: string): string {
  const key = keyFromEnv();
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

export function decryptToken(payload: string): string {
  return decryptWith(keyFromEnv(), payload);
}

/**
 * The same AES-256-GCM under a key the CALLER names (2026-11-26, Zoho): an integration's tokens
 * must not share Social's key, because Social's key is not set in production and setting it would
 * strand the mock accounts' ciphertext. These refuse to work without a configured key — there is no
 * dev fallback for a real refresh token.
 */
export function isKeyConfigured(raw: string | undefined): boolean {
  return !!raw && raw.length >= 16;
}
export function encryptWithKey(raw: string | undefined, plain: string): string {
  if (!isKeyConfigured(raw)) throw new Error('Encryption key is not configured');
  const key = keyFrom(raw);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}
export function decryptWithKey(raw: string | undefined, payload: string): string {
  if (!isKeyConfigured(raw)) throw new Error('Encryption key is not configured');
  return decryptWith(keyFrom(raw), payload);
}

function decryptWith(key: Buffer, payload: string): string {
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const enc = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

/** Scrub anything token-shaped before logging. Defense-in-depth for the "never log tokens" rule. */
export function redact(obj: unknown): unknown {
  if (obj == null) return obj;
  if (typeof obj === 'string') {
    return obj.replace(/(access_token|refresh_token|client_secret|code)=([^&\s]+)/gi, '$1=***');
  }
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      out[k] = /token|secret|cipher|code_verifier|authorization/i.test(k) ? '***' : redact(v);
    }
    return out;
  }
  return obj;
}

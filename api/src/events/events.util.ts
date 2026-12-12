import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
export const newId = () => crypto.randomUUID();

/**
 * Ticket encryption key: EVENTS_TICKET_ENC_KEY (Secret Manager). Deliberately NOT shared with JWT secrets.
 * The key is mandatory in production; a dev fallback exists only so unit tests/dev servers run.
 */
const encKey = () => {
  const k = process.env.EVENTS_TICKET_ENC_KEY;
  if (!k && process.env.NODE_ENV === 'production') throw new Error('EVENTS_TICKET_ENC_KEY is required in production');
  return crypto.createHash('sha256').update(k ?? 'dev-only-events-ticket-key').digest();
};
const linkKey = () => crypto.createHash('sha256').update('evt-line-link:' + (process.env.EVENTS_TICKET_ENC_KEY ?? 'dev-only-events-ticket-key')).digest();
/** Token that lets a web registration be tied to the LINE account that asked for the link (issued by the webhook, 24 h, HMAC-signed). */
export function signLineLink(lineUserId: string, ttlSec = 86400): string {
  const body = Buffer.from(JSON.stringify({ u: lineUserId, exp: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', linkKey()).update(body).digest('base64url');
}
export function verifyLineLink(token: string): string | null {
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', linkKey()).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return typeof p.u === 'string' && p.exp > Date.now() / 1000 ? p.u : null; } catch { return null; }
}
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export const normPhone = (p?: string | null): string | null => {
  if (!p) return null;
  let d = p.replace(/[^\d+]/g, '');
  if (d.startsWith('+66')) d = '0' + d.slice(3);
  else if (d.startsWith('66') && d.length === 11) d = '0' + d.slice(2);
  d = d.replace(/\D/g, '');
  return d.length >= 8 ? d : null;
};
export const normEmail = (e?: string | null): string | null => {
  const v = e?.trim().toLowerCase();
  return v ? v : null;
};
export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
export const maskPhone = (p?: string | null) => (p ? p.slice(0, 3) + '****' + p.slice(-3) : p ?? null);
export const maskEmail = (e?: string | null) => (e ? e.replace(/^(.).*(@.*)$/, '$1***$2') : e ?? null);

export const PDPA_VERSION = process.env.PDPA_VERSION ?? '2026-01';
export const TOKEN_PREFIX = 'CEMS1.';

/** Typed error carrying an HTTP status + stable code (mapped by the controllers). */
export class EvtError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) { super(message ?? code); }
}
export const bad = (code: string, msg?: string, extra?: Record<string, unknown>) => new EvtError(400, code, msg, extra);
export const notFound = (what: string) => new EvtError(404, `${what}_NOT_FOUND`);
export const conflict = (code: string, msg?: string, extra?: Record<string, unknown>) => new EvtError(409, code, msg, extra);
export const forbidden = (msg = 'Forbidden') => new EvtError(403, 'FORBIDDEN', msg);

/**
 * For a query over `evt_attendance l`: keeps the rows whose attendee's registration is not cancelled
 * (rows with no attendee, such as an invalid QR, pass). A registration may be cancelled after check-in.
 */
export const NOT_CANCELLED = Prisma.sql`NOT EXISTS (SELECT 1 FROM evt_attendees xa JOIN evt_registrations xr ON xr.id = xa.registration_id
  WHERE xa.id = l.attendee_id AND xr.status = 'cancelled')`;

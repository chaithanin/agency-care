/**
 * Security headers (owner, 2026-09-28).
 *
 * Four instructions the browser should follow on every response. They were missing entirely.
 *
 *   X-Content-Type-Options   don't guess a file's type and run it as something else
 *   X-Frame-Options          don't let another site put this app in a frame and trick staff into
 *                            clicking (SAMEORIGIN, not DENY, so a LINE/LIFF page inside our own
 *                            origin keeps working)
 *   Referrer-Policy          don't hand our internal page addresses to other sites
 *   Strict-Transport-Security  always come back over https — only sent when the request arrived
 *                            over https (Cloud Run terminates TLS and forwards the scheme), so a
 *                            developer on http://localhost is unaffected
 *
 * A Content-Security-Policy is deliberately NOT enforced: it is the one that breaks maps, fonts and
 * images when written blind. Since 2026-11-30 it is sent REPORT-ONLY (common/csp-report.ts): the
 * browser blocks nothing and reports what it would have blocked, so the policy can be fitted to
 * what the app really loads before anyone decides to enforce it.
 */

import { CSP_REPORT_ONLY } from './csp-report';

interface Req { secure?: boolean; headers: Record<string, string | string[] | undefined> }
interface Res { set(name: string, value: string): unknown }

export const HSTS_VALUE = 'max-age=31536000; includeSubDomains';

export function isHttps(req: Req): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  const first = Array.isArray(proto) ? proto[0] : proto;
  return String(first ?? '').split(',')[0].trim().toLowerCase() === 'https';
}

export function securityHeaders(req: Req, res: Res, next: () => void): void {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY);
  if (isHttps(req)) res.set('Strict-Transport-Security', HSTS_VALUE);
  next();
}

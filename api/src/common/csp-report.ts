/**
 * Content-Security-Policy, in REPORT-ONLY mode (owner, 2026-11-30, from the website audit).
 *
 * security-headers.ts left CSP out on purpose in September: written blind, it is the header that
 * breaks maps, fonts and images. Report-only is how it gets written with the app in front of us -
 * the browser enforces nothing, it only POSTs a report to /api/csp-report for each thing the policy
 * would have blocked. Once the reports are read and the policy fits what the app really loads, the
 * same string moves to `Content-Security-Policy`. That is a separate change with its own decision.
 *
 * What the app loads from elsewhere, read from web/src on 2026-11-30:
 *   scripts   Google Translate (translate.google.com, translate.googleapis.com, www.gstatic.com) and
 *             the LINE LIFF SDK (static.line-scdn.net)
 *   styles    MUI/emotion injects <style> tags, hence 'unsafe-inline' for styles only; Google
 *             Translate's own stylesheet; the static blueprint pages under /blueprints still use
 *             Google Fonts
 *   images    uploads, map tiles (tile.openstreetmap.org), LINE profile pictures, signed storage
 *             links - many hosts, so any https image
 *   connect   our API and its websocket ('self'), LIFF calls to LINE, Google Translate
 *   frames    Google Translate, LINE, Canva (a shared design's preview, Content Planner)
 * Anything missing from this list is exactly what the reports are for.
 */
export const CSP_REPORT_PATH = '/api/csp-report';

export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' https://translate.google.com https://translate.googleapis.com https://www.gstatic.com https://static.line-scdn.net",
  "style-src 'self' 'unsafe-inline' https://www.gstatic.com https://translate.googleapis.com https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' https://*.line.me https://*.line-scdn.net https://translate.googleapis.com",
  // Canva: the Content Planner shows a shared design's own preview (2026-12-30)
  "frame-src 'self' https://translate.google.com https://*.line.me https://www.canva.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  `report-uri ${CSP_REPORT_PATH}`,
].join('; ');

/** One violation, reduced to what is worth logging: no query strings (they can carry tokens). */
export interface CspViolation { directive: string; blocked: string; page: string; source: string }

const stripUrl = (u: unknown): string => {
  const s = String(u ?? '').trim();
  if (!s) return '';
  try {
    const url = new URL(s);
    return url.protocol.startsWith('http') ? `${url.origin}${url.pathname}` : url.protocol.replace(':', '');
  } catch {
    return s.slice(0, 60); // 'inline', 'eval', 'self', 'data' ...
  }
};
const pathOf = (u: unknown): string => {
  try { return new URL(String(u)).pathname; } catch { return ''; }
};

/**
 * Read either report shape: the classic `report-uri` body `{ "csp-report": {...} }`, or the
 * Reporting API's array of `{ type: 'csp-violation', body: {...} }`.
 */
export function parseCspReports(body: unknown): CspViolation[] {
  const items: Record<string, unknown>[] = [];
  if (Array.isArray(body)) {
    for (const r of body) if (r && typeof r === 'object' && (r as any).body) items.push((r as any).body);
  } else if (body && typeof body === 'object' && (body as any)['csp-report']) {
    items.push((body as any)['csp-report']);
  }
  return items.slice(0, 20).map((r) => ({
    directive: String(r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'] ?? '').split(' ')[0].slice(0, 40),
    blocked: stripUrl(r['blocked-uri'] ?? r.blockedURL),
    page: pathOf(r['document-uri'] ?? r.documentURL).slice(0, 120),
    source: stripUrl(r['source-file'] ?? r.sourceFile).slice(0, 160),
  })).filter((v) => v.directive);
}

/**
 * Keeps the log readable: each (directive, blocked) pair is logged once per instance per day with
 * the count seen so far, not once per page view.
 */
export class CspReportLog {
  private seen = new Map<string, { n: number; day: string }>();
  constructor(private readonly max = 500) {}

  /** Returns the line to log, or null when this pair was already logged today. */
  record(v: CspViolation, today = new Date().toISOString().slice(0, 10)): string | null {
    const key = `${v.directive} ${v.blocked}`;
    const cur = this.seen.get(key);
    if (cur && cur.day === today) { cur.n++; return null; }
    if (!cur && this.seen.size >= this.max) return null;
    this.seen.set(key, { n: 1, day: today });
    return `CSP report-only: ${v.directive} would block ${v.blocked || '(none)'} on ${v.page || '(unknown page)'}${v.source ? ` from ${v.source}` : ''}`;
  }

  counts(): { key: string; n: number }[] {
    return [...this.seen.entries()].map(([key, x]) => ({ key, n: x.n })).sort((a, b) => b.n - a.n);
  }
}

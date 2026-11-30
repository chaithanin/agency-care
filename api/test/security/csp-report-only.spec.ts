import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import express from 'express';
import { json } from 'express';
import { AddressInfo } from 'net';
import { securityHeaders } from '../../src/common/security-headers';
import { CSP_REPORT_ONLY, CSP_REPORT_PATH, CspReportLog, parseCspReports } from '../../src/common/csp-report';
import { CspReportController } from '../../src/common/csp-report.controller';
import { IS_PUBLIC_KEY } from '../../src/auth/guards';

/**
 * Content-Security-Policy in REPORT-ONLY mode (owner, 2026-11-30, from the website audit).
 *
 * Report-only blocks nothing. What would go wrong silently, and is pinned: the header being sent as
 * the ENFORCING one (that is a separate decision), the report endpoint needing a sign-in (browsers
 * send none), the JSON parser ignoring `application/csp-report` (every report would arrive empty),
 * and a URL's query string - which can carry a token - reaching the log.
 */
const headers = () => {
  const sent: Record<string, string> = {};
  securityHeaders({ headers: {} }, { set: (k: string, v: string) => (sent[k] = v) }, () => undefined);
  return sent;
};

describe('the header', () => {
  it('is sent report-only, never enforcing', () => {
    const h = headers();
    expect(h['Content-Security-Policy-Report-Only']).toBe(CSP_REPORT_ONLY);
    expect(h['Content-Security-Policy']).toBeUndefined();
  });

  it('reports to our own endpoint', () => {
    expect(CSP_REPORT_ONLY).toContain(`report-uri ${CSP_REPORT_PATH}`);
    expect(CSP_REPORT_PATH).toBe('/api/csp-report');
  });

  it('covers what the app is known to load, so the reports are about the unknown', () => {
    expect(CSP_REPORT_ONLY).toMatch(/script-src [^;]*https:\/\/static\.line-scdn\.net/); // LIFF SDK
    expect(CSP_REPORT_ONLY).toMatch(/script-src [^;]*https:\/\/translate\.google\.com/); // Google Translate
    expect(CSP_REPORT_ONLY).toMatch(/style-src [^;]*'unsafe-inline'/);                  // MUI / emotion
    expect(CSP_REPORT_ONLY).toMatch(/img-src [^;]*https:/);                              // map tiles, uploads
    expect(CSP_REPORT_ONLY).toMatch(/font-src 'self'/);                                  // fonts are ours now
    expect(CSP_REPORT_ONLY).not.toMatch(/script-src [^;]*'unsafe-(inline|eval)'/);
    expect(CSP_REPORT_ONLY).toMatch(/object-src 'none'/);
    expect(CSP_REPORT_ONLY).toMatch(/frame-ancestors 'self'/);
  });
});

describe('reading a report', () => {
  it('the classic report-uri body', () => {
    const v = parseCspReports({ 'csp-report': {
      'document-uri': 'https://agency.chaithanin.com/deals?token=SECRET',
      'violated-directive': 'script-src-elem',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/x.js?k=SECRET',
      'source-file': 'https://agency.chaithanin.com/assets/index-abc.js?v=1',
    } });
    expect(v).toEqual([{ directive: 'script-src-elem', blocked: 'https://evil.example/x.js', page: '/deals', source: 'https://agency.chaithanin.com/assets/index-abc.js' }]);
    expect(JSON.stringify(v)).not.toContain('SECRET');
  });

  it('the Reporting API array, and keywords like inline', () => {
    const v = parseCspReports([{ type: 'csp-violation', body: { documentURL: 'https://agency.chaithanin.com/plans', effectiveDirective: 'script-src-elem', blockedURL: 'inline' } }]);
    expect(v).toEqual([{ directive: 'script-src-elem', blocked: 'inline', page: '/plans', source: '' }]);
  });

  it('anything else is nothing, not an error', () => {
    for (const junk of [null, undefined, 'x', 42, {}, [], [{}], { 'csp-report': {} }]) expect(parseCspReports(junk)).toEqual([]);
  });

  it('a flood is cut to 20 per request', () => {
    const many = Array.from({ length: 500 }, () => ({ body: { effectiveDirective: 'img-src', blockedURL: 'https://x.example/a.png' } }));
    expect(parseCspReports(many)).toHaveLength(20);
  });
});

describe('the log', () => {
  const v = { directive: 'img-src', blocked: 'https://x.example/a.png', page: '/home', source: '' };

  it('logs a pair once a day, then counts it', () => {
    const log = new CspReportLog();
    expect(log.record(v, '2026-11-30')).toBe('CSP report-only: img-src would block https://x.example/a.png on /home');
    expect(log.record(v, '2026-11-30')).toBeNull();
    expect(log.record({ ...v, page: '/deals' }, '2026-11-30')).toBeNull(); // same pair, another page
    expect(log.counts()).toEqual([{ key: 'img-src https://x.example/a.png', n: 3 }]);
    expect(log.record(v, '2026-12-01')).not.toBeNull(); // a new day logs again
  });

  it('stops taking new pairs at its cap, so memory cannot be filled', () => {
    const log = new CspReportLog(2);
    expect(log.record({ ...v, blocked: 'a' })).not.toBeNull();
    expect(log.record({ ...v, blocked: 'b' })).not.toBeNull();
    expect(log.record({ ...v, blocked: 'c' })).toBeNull();
  });
});

describe('the endpoint', () => {
  it('is public, answers 204, and logs one warning per new pair', () => {
    const proto = CspReportController.prototype as any;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.report)).toBe(true);
    expect(Reflect.getMetadata('__httpCode__', proto.report)).toBe(204);
    const ctl = new CspReportController();
    const warn = jest.spyOn((ctl as any).logger, 'warn').mockImplementation(() => undefined);
    const body = { 'csp-report': { 'document-uri': 'https://a/b', 'effective-directive': 'font-src', 'blocked-uri': 'https://fonts.gstatic.com/x.woff2' } };
    ctl.report(body);
    ctl.report(body);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('the body of an application/csp-report POST is parsed, by the same parser main.ts installs', async () => {
    const main = readFileSync(join(__dirname, '..', '..', 'src', 'main.ts'), 'utf8');
    expect(main).toContain("app.use(CSP_REPORT_PATH, json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '64kb' }));");
    // and it comes BEFORE the general JSON parser, which would otherwise consume the stream first
    expect(main.indexOf('app.use(CSP_REPORT_PATH')).toBeLessThan(main.indexOf("app.use(json({ limit: '10mb'"));

    const app = express();
    let got: unknown = null;
    app.use(CSP_REPORT_PATH, json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '64kb' }));
    app.post(CSP_REPORT_PATH, (req, res) => { got = req.body; res.status(204).end(); });
    const server = app.listen(0);
    try {
      const port = (server.address() as AddressInfo).port;
      const r = await fetch(`http://127.0.0.1:${port}${CSP_REPORT_PATH}`, {
        method: 'POST', headers: { 'Content-Type': 'application/csp-report' },
        body: JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'https://x.example/a.png' } }),
      });
      expect(r.status).toBe(204);
      expect(parseCspReports(got)).toHaveLength(1);
    } finally {
      server.close();
    }
  });
});

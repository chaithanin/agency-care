import { HSTS_VALUE, isHttps, securityHeaders } from './security-headers';

const run = (req: { secure?: boolean; headers?: Record<string, string | string[] | undefined> }) => {
  const sent: Record<string, string> = {};
  const next = jest.fn();
  securityHeaders({ headers: {}, ...req }, { set: (k, v) => (sent[k] = v) }, next);
  return { sent, next };
};

describe('security headers', () => {
  it('every response says: do not guess the type, do not frame me, do not leak my addresses', () => {
    const { sent, next } = run({});
    expect(sent['X-Content-Type-Options']).toBe('nosniff');
    expect(sent['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(sent['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(next).toHaveBeenCalled();
  });

  it('"always use https" is sent on a real request, and not to a developer on http', () => {
    expect(run({ headers: { 'x-forwarded-proto': 'https' } }).sent['Strict-Transport-Security']).toBe(HSTS_VALUE);
    expect(run({ secure: true }).sent['Strict-Transport-Security']).toBe(HSTS_VALUE);
    expect(run({}).sent['Strict-Transport-Security']).toBeUndefined();
    expect(run({ headers: { 'x-forwarded-proto': 'http' } }).sent['Strict-Transport-Security']).toBeUndefined();
  });

  it('reads the scheme a proxy forwards, however it is written', () => {
    expect(isHttps({ headers: { 'x-forwarded-proto': 'https,http' } })).toBe(true); // first hop wins
    expect(isHttps({ headers: { 'x-forwarded-proto': ['https'] } })).toBe(true);
    expect(isHttps({ headers: { 'x-forwarded-proto': 'HTTPS' } })).toBe(true);
    expect(isHttps({ headers: {} })).toBe(false);
  });

  it('no Content-Security-Policy yet — it needs its own pass, and a wrong one breaks the map', () => {
    expect(Object.keys(run({}).sent)).not.toContain('Content-Security-Policy');
  });
});

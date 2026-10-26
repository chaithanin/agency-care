import * as fs from 'fs';
import * as path from 'path';

/**
 * Two findings from the 2026-10-26 sweep of what the site actually serves.
 *
 * 1. Every text asset went out uncompressed — ~2MB of JS and CSS on a cold load — because no
 *    middleware here ever asked for gzip and Cloud Run passes the body through untouched.
 * 2. The viewport meta capped zoom, so pinch-zoom was dead on every page. That is a WCAG failure,
 *    and the dense tables (Office Visits has 15 columns) were unreadable on a phone because of it.
 *
 * Both are one line each, and both are the kind of line that gets pasted back in from an older
 * copy of the file. These pin them.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

describe('text responses are compressed', () => {
  const MAIN = fs.readFileSync(repo('api', 'src', 'main.ts'), 'utf8');

  it('the middleware is registered', () => {
    expect(MAIN).toMatch(/^import compression from 'compression';$/m);
    expect(MAIN).toMatch(/app\.use\(\s*compression\(/);
  });

  it('before the body parser, so it wraps the static web build too', () => {
    // this file is CRLF, so match across the newline rather than spelling one
    const at = MAIN.search(/app\.use\(\s*compression\(/);
    const bodyParser = MAIN.indexOf('app.use(json(');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(bodyParser);
  });

  it('and skips socket.io, whose long-polling frames a buffer would delay', () => {
    expect(MAIN).toMatch(/filter:[^\n]*\/socket\.io\/[^\n]*\?\s*false\s*:\s*compression\.filter/);
  });

  it('with compression listed as a real dependency, not a stray import', () => {
    const pkg = JSON.parse(fs.readFileSync(repo('api', 'package.json'), 'utf8'));
    expect(pkg.dependencies.compression).toBeTruthy();
    expect(pkg.devDependencies['@types/compression']).toBeTruthy();
  });
});

describe('the viewport does not block zoom', () => {
  const HTML = fs.readFileSync(repo('web', 'index.html'), 'utf8');
  const viewport = /<meta name="viewport" content="([^"]*)"/.exec(HTML);

  it('there is exactly one viewport meta', () => {
    expect(viewport).not.toBeNull();
    expect(HTML.match(/<meta name="viewport"/g)).toHaveLength(1);
  });

  it('it caps neither the scale nor the user', () => {
    const content = viewport![1];
    expect(content).not.toMatch(/maximum-scale/);
    expect(content).not.toMatch(/user-scalable/);
    expect(content).not.toMatch(/minimum-scale/);
  });

  it('and still declares width and the notch inset', () => {
    const content = viewport![1];
    expect(content).toMatch(/width=device-width/);
    expect(content).toMatch(/viewport-fit=cover/);
  });
});

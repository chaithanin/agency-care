import { readFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import {
  IMMUTABLE_CACHE_CONTROL, IMMUTABLE_MAX_AGE_SECONDS, isImmutableAsset,
} from '../../src/common/immutable-assets';

/**
 * A content-hashed build file may be cached forever. Nothing else may.
 *
 * Measured on production, 31 Oct 2026:
 *
 *     GET /                           cache-control: public, max-age=0   <- correct
 *     GET /assets/index-CRrLwMfP.js   cache-control: public, max-age=0   <- immutable by name
 *
 * The danger in this change is not the hashed file; it is anything else getting the same header,
 * because a year-long `immutable` cache cannot be withdrawn from a browser that already fetched it.
 * So the tests below care far more about what must NOT match than about what must.
 */

describe('what may be cached for a year', () => {
  it('a hashed js, css, font or image under assets', () => {
    for (const p of [
      '/srv/public/assets/index-CRrLwMfP.js',
      '/srv/public/assets/vendor-heavy-CicjeJTP.js',
      '/srv/public/assets/NotificationCenterPage-D0jCr2Gs.js',
      '/srv/public/assets/index-Bq1xBjHa.css',
      '/srv/public/assets/Inter-A1b2C3d4.woff2',
      '/srv/public/assets/logo-9zYx8Wv7.svg',
      '/srv/public/assets/exportPdf-BLngY36-.js', // Vite's alphabet includes - and _
      '/srv/public/assets/useTags-BW2E0pgb.js',
    ]) {
      expect(isImmutableAsset(p)).toBe(true);
    }
  });

  it('and a Windows path too, because setHeaders is handed a filesystem path', () => {
    expect(isImmutableAsset('D:\\github\\agency-care\\api\\public\\assets\\index-CRrLwMfP.js')).toBe(true);
  });
});

describe('WHAT MUST NOT BE — a year-long immutable cache cannot be taken back', () => {
  it('index.html, which is what points at the hashed names', () => {
    // If this were frozen, a deploy would never reach a browser that had loaded the page once.
    expect(isImmutableAsset('/srv/public/index.html')).toBe(false);
    expect(isImmutableAsset('/srv/public/assets/index.html')).toBe(false);
  });

  it('an UNHASHED file someone drops into assets later', () => {
    // All 184 files in today's build are hashed, so a rule of "everything under /assets" would
    // behave identically — until this happens. That is why the match is on the hash.
    for (const p of [
      '/srv/public/assets/config.json',
      '/srv/public/assets/logo.svg',
      '/srv/public/assets/index.js',
      '/srv/public/assets/main.css',
      '/srv/public/assets/sw.js',
    ]) {
      expect(isImmutableAsset(p)).toBe(false);
    }
  });

  it('a hash that is too short to be one', () => {
    expect(isImmutableAsset('/srv/public/assets/a-b.js')).toBe(false);
    expect(isImmutableAsset('/srv/public/assets/page-abc123.js')).toBe(false); // 6 chars
  });

  it('a hashed-looking file OUTSIDE assets', () => {
    expect(isImmutableAsset('/srv/public/favicon-CRrLwMfP.ico')).toBe(false);
    expect(isImmutableAsset('/srv/uploads/photo-CRrLwMfP.jpg')).toBe(false);
  });

  it('an uploaded file, which is user content served from its own root', () => {
    expect(isImmutableAsset('/srv/uploads/assets-CRrLwMfP.jpg')).toBe(false);
    expect(isImmutableAsset('/srv/uploads/checkin/2026-10-31-CRrLwMfP.jpg')).toBe(false);
  });

  it('a directory, or something with no extension', () => {
    expect(isImmutableAsset('/srv/public/assets')).toBe(false);
    expect(isImmutableAsset('/srv/public/assets/index-CRrLwMfP')).toBe(false);
  });
});

describe('the header itself', () => {
  it('a year, and immutable so a browser does not even revalidate', () => {
    expect(IMMUTABLE_MAX_AGE_SECONDS).toBe(31_536_000);
    expect(IMMUTABLE_CACHE_CONTROL).toBe('public, max-age=31536000, immutable');
  });
});

describe('it is wired into the static handler', () => {
  const mod = readFileSync(join(__dirname, '..', '..', 'src', 'app.module.ts'), 'utf8');

  it('through setHeaders on the web build, not globally', () => {
    expect(mod).toMatch(/serveStaticOptions:\s*\{[\s\S]{0,400}?setHeaders/);
    expect(mod).toMatch(/if \(isImmutableAsset\(path\)\) res\.setHeader\('Cache-Control', IMMUTABLE_CACHE_CONTROL\)/);
  });

  it('and NOT on the uploads root, which serves user content', () => {
    // The uploads ServeStaticModule comes first in the file; it must be left alone.
    const uploads = mod.slice(mod.indexOf("serveRoot: '/uploads'") - 400, mod.indexOf("serveRoot: '/uploads'"));
    expect(uploads).not.toMatch(/setHeaders/);
  });
});

describe('every file the real build emits is hashed', () => {
  /**
   * The premise of the whole change. If a build ever emits an unhashed file into assets/ this test
   * says so — and because the predicate keys on the hash, that file is served exactly as it is
   * today rather than frozen, so this is a warning and not an outage.
   */
  const dist = join(__dirname, '..', '..', '..', 'web', 'dist', 'assets');

  it('or says which are not', () => {
    if (!existsSync(dist)) {
      // No build present (a clean checkout or CI without a web build) — nothing to check.
      expect(true).toBe(true);
      return;
    }
    const files = readdirSync(dist).filter((f) => !f.endsWith('.map'));
    expect(files.length).toBeGreaterThan(50);
    const unhashed = files.filter((f) => !isImmutableAsset(`/public/assets/${f}`));
    expect(unhashed).toEqual([]);
  });
});

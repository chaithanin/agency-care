import { existsSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Urbanist and Sarabun come from our own build, not fonts.googleapis.com (2026-11-30).
 *
 * The website audit found the Google stylesheet render-blocking on every page and the one resource
 * it could not check with Subresource Integrity. The fonts are now the same woff2 files, bundled by
 * Vite (fingerprinted, cached a year). What would break silently, and is pinned here: a face that
 * points at a missing file (the browser falls back without a sound), and losing the Thai subset of
 * Sarabun, which is the only face in the stack with Thai glyphs.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const css = readFileSync(repo('web', 'src', 'fonts', 'fonts.css'), 'utf8');
const faces = [...css.matchAll(/@font-face \{([^}]*)\}/g)].map((m) => m[1]);
const field = (f: string, name: string) => (new RegExp(`${name}: ([^;]+);`).exec(f) ?? [])[1];

describe('no Google Fonts request', () => {
  it('index.html no longer links or preconnects to Google Fonts', () => {
    const html = readFileSync(repo('web', 'index.html'), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '');
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });

  it('the app imports the local stylesheet', () => {
    expect(readFileSync(repo('web', 'src', 'main.tsx'), 'utf8')).toContain("import './fonts/fonts.css';");
  });
});

describe('every face points at a real file', () => {
  it('the same 22 faces Google served: Urbanist 400-800 and Sarabun 400/600/700', () => {
    expect(faces).toHaveLength(22);
    const fams = faces.map((f) => `${field(f, 'font-family')} ${field(f, 'font-weight')}`);
    for (const w of ['400', '500', '600', '700', '800']) expect(fams).toContain(`'Urbanist' ${w}`);
    for (const w of ['400', '600', '700']) expect(fams).toContain(`'Sarabun' ${w}`);
  });

  it('each src is a local woff2 that exists and is a real font file', () => {
    for (const f of faces) {
      const src = /src: url\('\.\/files\/([\w.-]+\.woff2)'\) format\('woff2'\);/.exec(f);
      expect(src).not.toBeNull();
      const file = repo('web', 'src', 'fonts', 'files', src![1]);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(1000);
      expect(readFileSync(file).subarray(0, 4).toString('latin1')).toBe('wOF2');
    }
  });

  it('each face keeps its unicode-range, so a page downloads only the scripts it uses', () => {
    for (const f of faces) expect(field(f, 'unicode-range')).toMatch(/^U\+/);
  });

  it('Sarabun keeps its Thai subset at every weight - the only Thai glyphs in the stack', () => {
    for (const w of ['400', '600', '700']) {
      const thai = faces.find((f) => field(f, 'font-family') === "'Sarabun'" && field(f, 'font-weight') === w && /U\+0E01/.test(field(f, 'unicode-range') ?? ''));
      expect(thai).toBeDefined();
    }
    expect(readFileSync(repo('web', 'src', 'theme', 'glass.ts'), 'utf8')).toContain('"Urbanist", "Sarabun"');
  });

  it('font-display: swap on every face, as Google served them, so text never waits for a font', () => {
    for (const f of faces) expect(field(f, 'font-display')).toBe('swap');
  });
});

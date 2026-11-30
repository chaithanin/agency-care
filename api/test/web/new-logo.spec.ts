import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * New logo and icon (owner, 2026-11-30: "logo and Icon of this project" - the heart, the three
 * people and the hand, with "Agency Care / Chaitanin" underneath).
 *
 * The full artwork is the logo on the sidebar and the sign-in page. The heart-and-people mark alone
 * is the icon: browser tab, phone home screen, link previews in LINE. Every reference carries a
 * version query, because the file names did not change and browsers, the service worker and LINE
 * all keep the old pictures otherwise. A PNG's width and height are read from its header, so the
 * sizes the manifest promises are checked against the files themselves.
 */
const web = join(__dirname, '..', '..', '..', 'web');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
function pngSize(p: string) {
  const b = readFileSync(join(web, 'public', p));
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
const V = '?v=20261130';

describe('the new logo and icon', () => {
  it('every icon file exists at the size it is declared as', () => {
    expect(pngSize('icon-192.png')).toEqual([192, 192]);
    expect(pngSize('icon-512.png')).toEqual([512, 512]);
    expect(pngSize('icon-maskable-512.png')).toEqual([512, 512]);
    expect(pngSize('apple-touch-icon.png')).toEqual([180, 180]);
    expect(pngSize('favicon-32.png')).toEqual([32, 32]);
    expect(existsSync(join(web, 'public', 'logo.png'))).toBe(true);
  });

  it('the page, the manifest and the two logo places ask for the new versions', () => {
    const html = read('index.html');
    expect(html).toContain(`href="/favicon-32.png${V}"`);
    expect(html).toContain(`href="/apple-touch-icon.png${V}"`);
    expect(html).toContain(`content="https://agency.chaithanin.com/icon-512.png${V}"`);
    const m = JSON.parse(read('public/manifest.webmanifest'));
    expect(m.icons.map((i: { src: string }) => i.src)).toEqual([`/icon-192.png${V}`, `/icon-512.png${V}`, `/icon-maskable-512.png${V}`]);
    for (const p of ['src/components/Layout.tsx', 'src/pages/LoginPage.tsx']) {
      expect(read(p)).toContain(`src="/logo.png${V}"`);
      expect(read(p)).not.toMatch(/src="\/logo\.png"/);
    }
  });
});

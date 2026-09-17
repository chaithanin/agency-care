import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { AUDIENCES, MENUS } from './rich-menu.definitions';
import { pngSize } from './line-rich-menu.service';

// The committed images are what gets uploaded to LINE — guard their size and dimensions here,
// so a regenerated image that doesn't match its menu fails CI instead of failing at publish.
describe('rich menu images', () => {
  for (const audience of AUDIENCES) {
    it(`${audience}.png matches its menu and LINE's limits`, () => {
      const file = join(__dirname, '..', '..', 'assets', 'rich-menu', `${audience}.png`);
      expect(existsSync(file)).toBe(true);
      const buf = readFileSync(file);
      expect(pngSize(buf)).toEqual(MENUS[audience].size);
      expect(buf.length).toBeLessThanOrEqual(1024 * 1024);
    });
  }

  it('pngSize rejects non-PNG bytes', () => {
    expect(pngSize(Buffer.from('GIF89a not a png at all......'))).toBeNull();
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  NAME_LINE_HEIGHT, NAME_MAX_LINES, lineOffsets, nameLines, shortCompanyName,
} from '../../../web/src/components/chartNameLines';

/**
 * Owner, 2026-12-30, three phone screenshots of the Agency Report boxes (Visits we made, Calls and
 * messages, They visited us) with the name column boxed: "Please fix interface view the text is
 * overlap each other's lines".
 */

// a stand-in for the browser's measuring: every character 6 wide
const six = (s: string) => s.length * 6;

describe('a long name keeps to its own row', () => {
  it('at most two lines, each within the room, the rest cut with …', () => {
    const lines = nameLines('Etagi Property Co. Ltd./Etagi property /Etagi Plus', 96, six);
    expect(lines.length).toBeLessThanOrEqual(NAME_MAX_LINES);
    for (const l of lines) expect(six(l)).toBeLessThanOrEqual(96);
    expect(lines[lines.length - 1].endsWith('…')).toBe(true);
    expect(lines[0]).toBe('Etagi Property');
  });
  it('a name that fits is left as it is, on one line or two', () => {
    expect(nameLines('Thai Legacy', 96, six)).toEqual(['Thai Legacy']);
    expect(nameLines('Dynasty Real Estate', 96, six)).toEqual(['Dynasty Real', 'Estate']);
  });
  it('a word wider than the room is broken, never run out of the column', () => {
    const lines = nameLines('Supercalifragilisticexpialidocious', 60, six);
    expect(lines.length).toBe(2);
    for (const l of lines) expect(six(l)).toBeLessThanOrEqual(60);
  });
  it('NEGATIVE - nothing to show is nothing drawn', () => {
    expect(nameLines('', 96, six)).toEqual([]);
    expect(nameLines('   ', 96, six)).toEqual([]);
  });
  it('two lines fit in a bar\'s row (30 apart) at the sizes the charts use, centred on the bar', () => {
    for (const size of [10, 11]) {
      expect(NAME_MAX_LINES * size * NAME_LINE_HEIGHT).toBeLessThan(30);
      const [a, b] = lineOffsets(2, size);
      // the middle of the two lines is the bar's middle
      expect((a + b) / 2).toBeCloseTo(0.35 * size, 5);
    }
    expect(lineOffsets(1, 10)).toEqual([3.5]);
  });
});

describe('the words every company carries are left off the axis', () => {
  const cases: [string, string][] = [
    ['All Thai Luxury Co.,Ltd', 'All Thai Luxury'],
    ['Unreal Estate Pattaya Co., Ltd', 'Unreal Estate Pattaya'],
    ['Neginskiy Bureau Real Estate L.L.C', 'Neginskiy Bureau Real Estate'],
    ['PEMA LEGAL CO LTD', 'PEMA LEGAL'],
    ['Heritage Co., Ltd.', 'Heritage'],
    ['Siam Homes Company Limited', 'Siam Homes'],
    ['Etagi Property Co. Ltd./Etagi property /Etagi Plus Co', 'Etagi Property Co. Ltd./Etagi property /Etagi Plus'],
    ['บริษัท ชัยธานินทร์ จำกัด', 'ชัยธานินทร์'],
    ['PREC/Siam premium properties', 'PREC/Siam premium properties'],
  ];
  for (const [full, short] of cases) it(`${full} → ${short}`, () => expect(shortCompanyName(full)).toBe(short));
  it('NEGATIVE - a name that is only the ending is kept whole', () => {
    expect(shortCompanyName('Co., Ltd.')).toBe('Co., Ltd.');
    expect(shortCompanyName('Ltd')).toBe('Ltd');
  });
});

describe('the Agency Report boxes draw their names this way', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const charts = read('components', 'agency', 'AgencyActivityCharts.tsx');
  const tick = read('components', 'NameTick.tsx');
  it('the name column is NameTick, every bar named, the full name on hover', () => {
    expect(charts).toContain("import NameTick from '../NameTick';");
    expect(charts).toMatch(/<YAxis type="category" dataKey="name" width=\{phone \? 104 : 150\} interval=\{0\}\n\s+tick=\{\(t\) => <NameTick \{\.\.\.t\} maxWidth=\{phone \? 96 : 142\}/);
    expect(charts).not.toContain('tick={{ fontSize: phone ? 10 : 11 }}');
    expect(tick).toContain('<title>{full}</title>');
    expect(tick).toContain('nameLines(shorten ? shortCompanyName(full) : full, maxWidth');
  });
});

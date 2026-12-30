import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import {
  BAND_GAP, NAME_LINE_HEIGHT, NAME_MAX_LINES, bottomLayout, lineOffsets, linesThatFit, nameLines, shortCompanyName,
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
    // the agency names still lose their "Co., Ltd." there, as on 01661-nek
    expect(charts).toContain("fontFamily={String(theme.typography.fontFamily ?? '')} shorten />} />");
    expect(tick).toContain('if (shorten) shown = shortCompanyName(shown);');
  });
});

/**
 * Owner, 2026-12-30, the next day's ask: "Fix the overlapping names in the other charts too". Every
 * chart has its own row height and column width, so the label works out the room it has.
 */
describe('as many lines as a bar\'s row holds', () => {
  it('two where they fit, one where they do not', () => {
    expect(linesThatFit(28, 11)).toBe(2); // a 30 row, as the Agency Report boxes
    expect(linesThatFit(32, 12)).toBe(2); // the Sold report's 34 rows
    expect(linesThatFit(24, 12)).toBe(1); // the team report's sellers, 26 apart
    expect(linesThatFit(26, 13)).toBe(1);
  });
  it('lines that fit never reach the next row', () => {
    for (const size of [10, 11, 12, 13]) for (let row = 8; row <= 80; row += 1) {
      const n = linesThatFit(row - 2, size);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(NAME_MAX_LINES);
      if (n > 1) expect(n * size * NAME_LINE_HEIGHT).toBeLessThanOrEqual(row);
    }
  });
  it('NEGATIVE - a row of no known size keeps the two lines, never none', () => {
    expect(linesThatFit(0, 11)).toBe(NAME_MAX_LINES);
    expect(linesThatFit(Number.NaN, 11)).toBe(NAME_MAX_LINES);
    expect(linesThatFit(3, 11)).toBe(1);
  });
});

describe('a name under a column keeps to its column', () => {
  const sin = (deg: number) => Math.abs(Math.sin((deg * Math.PI) / 180));
  it('a wide column takes its name straight, in its column', () => {
    expect(bottomLayout(80, 40, 11)).toEqual({ angle: 0, room: 80 - BAND_GAP, lines: 2 });
    expect(bottomLayout(80, 30, 11)).toEqual({ angle: 0, room: 80 - BAND_GAP, lines: 1 });
  });
  it('a narrow column under a tall axis takes it at 45°, longer than its column would allow', () => {
    const l = bottomLayout(30, 80, 10, -45);
    expect(l.angle).toBe(-45);
    expect(l.room).toBeCloseTo(70 / sin(45), 5);
    expect(bottomLayout(30, 80, 11).angle).toBe(-45); // no tilt of its own, but more room tilted
  });
  it('a chart\'s shallow tilt is kept where the columns are far apart, made steeper where they are not', () => {
    expect(bottomLayout(80, 54, 10, -15)).toMatchObject({ angle: -15, lines: 1 });
    expect(bottomLayout(37, 54, 10, -15).angle).toBe(-45); // 8 stages on a phone ran into each other at 15°
    expect(bottomLayout(37, 54, 10, -18).angle).toBe(-45);
    expect(bottomLayout(15, 54, 10, -45).angle).toBe(-90); // the narrowest stand upright
  });
  it('tilted names always clear the next one; straight names never pass their column', () => {
    for (const size of [10, 11, 12]) for (const tilt of [0, -15, -18, -45]) for (const axis of [30, 40, 54, 80])
      for (let band = 18; band <= 200; band += 1) {
        const l = bottomLayout(band, axis, size, tilt);
        if (!l.angle) { expect(l.room).toBeLessThanOrEqual(band - BAND_GAP); continue; }
        expect(l.lines).toBe(1);
        if (l.angle !== -90) expect(band * sin(l.angle)).toBeGreaterThanOrEqual(size * NAME_LINE_HEIGHT + 2);
        // and the line stays in the room under the axis
        expect(l.room * sin(l.angle)).toBeLessThanOrEqual(Math.max(axis - 10, 24 * sin(l.angle)) + 1e-9);
      }
  });
  it('a tilted name never runs off the chart\'s left edge (the first column\'s)', () => {
    const first = bottomLayout(140, 54, 10, -15, 90);
    expect(first.angle).toBe(-15);
    expect(first.room * Math.cos((15 * Math.PI) / 180)).toBeLessThanOrEqual(90);
    expect(bottomLayout(140, 54, 10, -15).room).toBeCloseTo(44 / sin(15), 5); // further in, the room under the axis
    expect(bottomLayout(15, 54, 10, -45, 20).room).toBe(44); // upright names do not run sideways at all
  });
  it('NEGATIVE - a column of no known width keeps the chart\'s own tilt, or stands straight', () => {
    expect(bottomLayout(0, 54, 10, -15).angle).toBe(-15);
    expect(bottomLayout(Number.NaN, 30, 11).angle).toBe(0);
  });
});

describe('every chart in the system draws its names this way', () => {
  const src = join(__dirname, '..', '..', '..', 'web', 'src');
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.tsx')) files.push(p); } };
  walk(src);
  /** Each `<YAxis …>` / `<XAxis …>` element whole, braces counted, so a tick drawn inside it is part of it. */
  const axes = (text: string, tag: string) => {
    const out: string[] = [];
    let at = text.indexOf(`<${tag}`);
    while (at >= 0) {
      let depth = 0; let i = at + tag.length + 1;
      for (; i < text.length; i++) {
        const c = text[i];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (depth === 0 && c === '>') break;
      }
      out.push(text.slice(at, i + 1).replace(/\s+/g, ' '));
      at = text.indexOf(`<${tag}`, i);
    }
    return out;
  };
  const found: { file: string; axis: string }[] = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const a of axes(text, 'YAxis')) if (/type="category"/.test(a)) found.push({ file: relative(src, f), axis: a });
    for (const a of axes(text, 'XAxis')) if (!/type="number"/.test(a) && /interval=\{0\}|angle=/.test(a)) found.push({ file: relative(src, f), axis: a });
  }
  it('finds the charts (14 name columns beside bars, 9 rows of names under columns, and the two examples)', () => {
    expect(found.length).toBeGreaterThanOrEqual(25);
    const pages = new Set(found.map((x) => x.file.split(/[\\/]/).pop()));
    for (const p of ['AgencyActivityCharts.tsx', 'SoldReport.tsx', 'IntelCharts.tsx', 'AgencyTeamReport.tsx', 'AgencyScorePage.tsx', 'Crm360Page.tsx',
      'ExpensePage.tsx', 'OmnichannelOverviewPage.tsx', 'SalesDashboardTab.tsx', 'StaffTasksTeams.tsx', 'OnlineSummaryReport.tsx']) expect(pages).toContain(p);
  });
  it('NEGATIVE - none draws a name the old way, which ran into the next one', () => {
    const old = found.filter((x) => !/<NameTick\b|<FaceTick\b|face\('(left|bottom)'/.test(x.axis));
    expect(old.map((x) => `${x.file}: ${x.axis}`)).toEqual([]);
  });
  it('every bar beside a name column is named (none hidden)', () => {
    const hidden = found.filter((x) => /<YAxis/.test(x.axis) && !/interval=\{0\}/.test(x.axis) && !x.file.endsWith('Tick.tsx'));
    expect(hidden.map((x) => `${x.file}: ${x.axis}`)).toEqual([]);
  });
  it('a face\'s name is cut to its own room too', () => {
    const face = readFileSync(join(src, 'components', 'FaceTick.tsx'), 'utf8');
    expect(face).toContain("side === 'left' ? axis - FACE_ROOM - 8 : axis / Math.max(1, Number(visibleTicksCount) || 1) - BAND_GAP");
    expect(face).toContain('nameLines(words, Math.max(12, room), measureWith(fontSize), 1)');
  });
});

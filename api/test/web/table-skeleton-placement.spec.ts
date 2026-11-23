import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * <TableSkeleton> renders table ROWS. Used where no <TableBody> is open around it (a page or tab
 * that returns early while loading) it puts <tr> inside a <div>: the browser repairs it and React
 * logs validateDOMNesting. Found on the Holding tab of Booking (2026-11-23); the sweep found 14
 * such places. Those use <TableSkeletonBlock>, which brings its own table.
 */
const SRC = join(__dirname, '..', '..', '..', 'web', 'src');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return tsxFiles(p);
    return n.endsWith('.tsx') ? [p] : [];
  });
}

/** Every `<TableSkeleton` use, with whether a <TableBody> is open before it (within 1,500 chars). */
function uses() {
  const out: { at: string; insideBody: boolean }[] = [];
  for (const p of tsxFiles(SRC)) {
    const rel = relative(SRC, p).replace(/\\/g, '/');
    if (rel === 'components/Skeletons.tsx') continue; // the definitions themselves
    const src = readFileSync(p, 'utf8');
    for (const m of src.matchAll(/<TableSkeleton(?![A-Za-z])/g)) {
      const before = src.slice(0, m.index);
      const open = before.lastIndexOf('<TableBody');
      const close = before.lastIndexOf('</TableBody>');
      const line = before.split('\n').length;
      out.push({ at: `${rel}:${line}`, insideBody: open > close && open !== -1 && (m.index! - open) < 1500 });
    }
  }
  return out;
}

describe('table skeleton rows are always inside a table body', () => {
  const all = uses();

  it('the sweep sees the app (control: there are many row skeletons, and most are fine)', () => {
    // A zero here would mean the walk found nothing, and the next assertion would pass for free.
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter((u) => u.insideBody).length).toBeGreaterThan(50);
  });

  it('none sits outside a <TableBody> — use <TableSkeletonBlock> there', () => {
    expect(all.filter((u) => !u.insideBody).map((u) => u.at)).toEqual([]);
  });

  it('the block version exists and brings its own table', () => {
    const sk = readFileSync(join(SRC, 'components', 'Skeletons.tsx'), 'utf8');
    expect(sk).toContain('export function TableSkeletonBlock(');
    expect(sk).toContain('<TableBody><TableSkeleton {...props} /></TableBody>');
  });

  it('the Holding tab, where it was seen, uses the block version', () => {
    const page = readFileSync(join(SRC, 'pages', 'HoldingUnitsPage.tsx'), 'utf8');
    expect(page).toContain('<TableSkeletonBlock rows={8} />');
  });
});

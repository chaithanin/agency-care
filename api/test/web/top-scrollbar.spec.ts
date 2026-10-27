import * as fs from 'fs';
import * as path from 'path';
import { needsTopBar, mirrorScrollLeft, findScroller, MIN_OVERFLOW } from '../../../web/src/components/topScroll';

/**
 * A second horizontal scrollbar above wide tables (owner, 2026-10-27:
 * "ทุกหน้าที่มีข้อมูลล้นจอ ให้ทำ scroll ทั้งบนและล่าง").
 *
 * A fifteen-column table hundreds of rows long had its only scrollbar at the bottom, so reading
 * sideways meant scrolling to the end of the table, dragging, and scrolling back up to the header.
 *
 * The arithmetic is here because it is the part that can be wrong quietly: an off-by-two in the
 * overflow test puts a dead scrollbar above most tables in the app, and a pixel-copy sync jumps
 * during a resize. The DOM wiring is asserted at the end by reading the component.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

describe('when a table needs a top bar at all', () => {
  it('not when it fits', () => {
    expect(needsTopBar({ scrollWidth: 800, clientWidth: 800 })).toBe(false);
  });

  it('not for a rounding difference', () => {
    // `scrollWidth` is rounded up by the browser while `clientWidth` is not, so a table that fits
    // exactly reports one or two pixels of overflow. Treating that as overflow would put a dead
    // scrollbar above most tables in the application.
    expect(needsTopBar({ scrollWidth: 802, clientWidth: 800 })).toBe(false);
    expect(needsTopBar({ scrollWidth: 800 + MIN_OVERFLOW - 1, clientWidth: 800 })).toBe(false);
  });

  it('yes once the overflow is real', () => {
    expect(needsTopBar({ scrollWidth: 800 + MIN_OVERFLOW, clientWidth: 800 })).toBe(true);
    expect(needsTopBar({ scrollWidth: 2400, clientWidth: 800 })).toBe(true);
  });
});

describe('keeping the two scrollbars in step', () => {
  const bar = { scrollWidth: 2400, clientWidth: 800 };

  it('start maps to start and end maps to end', () => {
    expect(mirrorScrollLeft({ ...bar, scrollLeft: 0 }, bar)).toBe(0);
    expect(mirrorScrollLeft({ ...bar, scrollLeft: 1600 }, bar)).toBe(1600);
  });

  it('is proportional, so a momentary width difference cannot make it jump', () => {
    // during a resize the two elements can report different clientWidths for a frame; a pixel copy
    // then scrolls the table somewhere the user did not ask for
    const narrower = { scrollWidth: 2400, clientWidth: 600 };
    expect(mirrorScrollLeft({ ...bar, scrollLeft: 800 }, narrower)).toBe(900); // half way, both ways
  });

  it('returns 0 rather than NaN or Infinity when nothing can scroll', () => {
    const still = { scrollWidth: 800, clientWidth: 800 };
    expect(mirrorScrollLeft({ ...still, scrollLeft: 0 }, bar)).toBe(0);
    expect(mirrorScrollLeft({ ...bar, scrollLeft: 100 }, still)).toBe(0);
  });

  it('clamps a scrollLeft past the end instead of overshooting', () => {
    // browsers allow a transient scrollLeft beyond the maximum during an elastic scroll
    expect(mirrorScrollLeft({ ...bar, scrollLeft: 99999 }, bar)).toBe(1600);
    expect(mirrorScrollLeft({ ...bar, scrollLeft: -50 }, bar)).toBe(0);
  });
});

describe('finding the element a table actually scrolls inside', () => {
  /** The smallest fake that exercises the walk: a chain of parents with their own styles. */
  type Node = { parentElement: Node | null; overflowX: string; scrollWidth: number; clientWidth: number };
  const chain = (...specs: [string, number, number][]): Node[] => {
    const nodes = specs.map(([overflowX, scrollWidth, clientWidth]) => ({
      parentElement: null as Node | null, overflowX, scrollWidth, clientWidth,
    }));
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].parentElement = nodes[i + 1];
    return nodes;
  };
  const find = (nodes: Node[], stopAt: Node | null = null) =>
    findScroller(nodes[0] as never, (el) => ({ overflowX: (el as unknown as Node).overflowX }), stopAt as never);

  it('walks past wrappers that do not scroll', () => {
    // the overflow is on TableContainer in some places, a plain Box in others, and sometimes a
    // wrapper two levels up - so the parent cannot be assumed
    const nodes = chain(
      ['visible', 2400, 2400],   // the table
      ['visible', 2400, 2400],   // a Box with no overflow
      ['visible', 2400, 2400],   // a Paper
      ['auto', 2400, 800],       // the real scroller, three levels up
      ['visible', 800, 800],
    );
    expect(find(nodes)).toBe(nodes[3]);
  });

  it('returns the nearest ancestor that both can and does scroll', () => {
    const nodes = chain(
      ['visible', 2400, 2400],
      ['auto', 2400, 800],
      ['visible', 800, 800],
    );
    expect(find(nodes)).toBe(nodes[1]);
  });

  it('ignores an ancestor that could scroll but does not need to', () => {
    const nodes = chain(
      ['visible', 800, 800],
      ['auto', 800, 800],       // overflow allowed, nothing overflowing
      ['visible', 800, 800],
    );
    expect(find(nodes)).toBeNull();
  });

  it('accepts overflow: scroll as well as auto', () => {
    const nodes = chain(['visible', 2400, 2400], ['scroll', 2400, 800]);
    expect(find(nodes)).toBe(nodes[1]);
  });

  it('stops at the boundary it is given rather than walking out of the page', () => {
    const nodes = chain(['visible', 2400, 2400], ['auto', 2400, 800]);
    expect(find(nodes, nodes[1])).toBeNull();
  });
});

describe('the DOM wiring', () => {
  const comp = fs.readFileSync(repo('web', 'src', 'components', 'TopScrollbars.tsx'), 'utf8');
  const layout = fs.readFileSync(repo('web', 'src', 'components', 'Layout.tsx'), 'utf8');

  it('is mounted once, in Layout, so it covers every page including later ones', () => {
    // 105 files set overflowX and only 19 use TableContainer, so there is no single component to
    // change; keying on the <table> element covers every wrapper style
    expect(layout).toMatch(/<TopScrollbars \/>/);
    expect(layout).toMatch(/import TopScrollbars from '\.\/TopScrollbars'/);
    expect(comp).toMatch(/querySelectorAll\('table'\)/);
  });

  it('inserts the bar as a SIBLING of the scroller, never inside it', () => {
    // a child would scroll away with the content it is meant to control
    expect(comp).toMatch(/parentElement!\.insertBefore\(bar, scroller\)/);
  });

  it('marks its own bars and skips them, so a re-scan cannot stack them', () => {
    // the first thing a MutationObserver does is observe its own insertions
    expect(comp).toMatch(/bar\.setAttribute\(MARK, '1'\)/);
    expect(comp).toMatch(/scroller\.hasAttribute\(MARK\) \|\| scroller\.closest\(`\[\$\{MARK\}\]`\)/);
    expect(comp).toMatch(/if \(records\.every\(/);
  });

  it('guards the two-way sync against feeding itself', () => {
    expect(comp).toMatch(/if \(syncing\) return;/);
  });

  it('cleans up everything it created when it unmounts', () => {
    const cleanup = comp.slice(comp.indexOf('return () => {'));
    for (const call of ['mo.disconnect()', 'ro.disconnect()', 'removeEventListener', 'drop(s)']) {
      expect(cleanup).toContain(call);
    }
  });

  it('stays out of the way on a phone, where every table overflows', () => {
    // a 10px bar above each of several tables would be most of a phone screen, and the bottom bar
    // is already within reach there
    expect(comp).toMatch(/window\.innerWidth < MIN_VIEWPORT/);
  });

  it('hides itself when printing, and is hidden from screen readers', () => {
    expect(comp).toMatch(/@media print\{\[\$\{MARK\}\]\{display:none\}\}/);
    expect(comp).toMatch(/aria-hidden', 'true'/);
  });

  it('leaves a per-page opt-out', () => {
    expect(comp).toMatch(/hasAttribute\('data-no-xtop'\)/);
  });
});

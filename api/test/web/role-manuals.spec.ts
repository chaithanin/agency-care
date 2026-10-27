import * as fs from 'fs';
import * as path from 'path';

/**
 * The role manuals (owner, 2026-10-27: "เขียนเล่มโรลใหม่ด้วย").
 *
 * The hand-written editions were last touched on 2026-07-15 and were 757 commits out of date before
 * anybody noticed, because nothing inside a book can show that the application moved. Rewriting
 * them by hand would buy three months and then repeat, so they are generated from the menu and
 * these assertions are what keep them honest:
 *
 *   · every screen a role's menu can reach appears in that role's book;
 *   · an administrator-only screen never appears in the closer's own sections;
 *   · the books agree with each other on the numbers they both print;
 *   · they are in English, like the application.
 *
 * Regenerate with `node docs/build-role-manuals.js`.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const LAYOUT = fs.readFileSync(repo('web', 'src', 'components', 'Layout.tsx'), 'utf8');

const book = (f: string) => fs.readFileSync(repo('docs', f), 'utf8');
const SYSTEM = book('manual-1-system.html');
const ADMIN = book('manual-2-admin.html');
const MANAGER = book('manual-3-manager.html');
const SALES = book('manual-4-sales.html');
const STAFF = book('manual-6-staff.html');

/** Brace-balanced, for the same reason the generator is: nested `sx={{ … }}` breaks `[^}]*`. */
function items(src: string) {
  const out: { to: string; adminOnly: boolean }[] = [];
  const re = /\{ to: '([^']+)',/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 0;
    let end = m.index;
    for (let i = m.index; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    out.push({ to: m[1], adminOnly: /adminOnly: true/.test(src.slice(m.index, end)) });
    re.lastIndex = end;
  }
  return out;
}
const between = (from: string, to?: string) => {
  const a = LAYOUT.indexOf(from);
  expect(a).toBeGreaterThan(-1);
  return LAYOUT.slice(a, to ? LAYOUT.indexOf(to, a) : undefined);
};

const managerItems = items(between('const managerGroups = [', 'const salesNav'));
const salesItems = items(between('const salesNav = [', 'const staffNav'));
const staffItems = items(between('const staffNav = [', 'const navItems'));
const has = (html: string, p: string) => html.includes(`<code>${p}</code>`);

describe('the books are read from the menu, not from a list kept by hand', () => {
  it('finds all three menus, so nothing below passes vacuously', () => {
    expect(managerItems.length).toBeGreaterThan(70);
    expect(salesItems.length).toBeGreaterThan(15);
    expect(staffItems.length).toBeGreaterThan(10);
    expect(managerItems.some((i) => i.adminOnly)).toBe(true);
  });

  it('the administrator book covers every screen in the grouped menu', () => {
    expect([...new Set(managerItems.map((i) => i.to))].filter((p) => !has(ADMIN, p))).toEqual([]);
  });

  it('the sales book covers every screen in the sales menu', () => {
    expect([...new Set(salesItems.map((i) => i.to))].filter((p) => !has(SALES, p))).toEqual([]);
  });

  it('the HR & Marketing book covers every screen in the staff menu', () => {
    // this audience had its own menu and no manual at all until 2026-10-27
    expect([...new Set(staffItems.map((i) => i.to))].filter((p) => !has(STAFF, p))).toEqual([]);
  });

  it('the system book covers all three menus', () => {
    const all = [...new Set([...managerItems, ...salesItems, ...staffItems].map((i) => i.to))];
    expect(all.filter((p) => !has(SYSTEM, p))).toEqual([]);
  });
});

describe('the closer book does not promise what a closer cannot reach', () => {
  const adminOnly = [...new Set(managerItems.filter((i) => i.adminOnly).map((i) => i.to))];
  /** Everything before the closing section, which lists the refusals on purpose. */
  const ownSections = MANAGER.slice(0, MANAGER.indexOf('Not available to you'));

  it('there are administrator-only screens to test against', () => {
    expect(adminOnly.length).toBeGreaterThan(3);
  });

  it('none of them appears among the screens the book offers', () => {
    expect(adminOnly.filter((p) => has(ownSections, p))).toEqual([]);
  });

  it('but every one is named at the end, so a refusal is never a mystery', () => {
    const refusals = MANAGER.slice(MANAGER.indexOf('Not available to you'));
    expect(adminOnly.filter((p) => !has(refusals, p))).toEqual([]);
  });
});

describe('the books agree with each other', () => {
  it('on how many screens a closer sees', () => {
    // Commission is administrator-only in TWO groups: one screen, two menu entries. Book 1 used to
    // subtract the deduplicated count and print 73 while Book 3 counted its own tables and printed
    // 72. Two generated books disagreeing by one is worse than a hand-written mistake, because the
    // reader has no reason to doubt either.
    const inSystem = Number(/administrator-only screens<\/td><td>(\d+)</.exec(SYSTEM)?.[1]);
    const inManager = Number(/· (\d+) screens · generated/.exec(MANAGER)?.[1]);
    expect(inSystem).toBeGreaterThan(0);
    expect(inSystem).toBe(inManager);
  });

  it('on what a screen is for — one copy of that sentence, shared with the Module Reference', () => {
    const gen = fs.readFileSync(repo('docs', 'build-role-manuals.js'), 'utf8');
    expect(gen).toMatch(/require\('\.\/module-data'\)/);
    const modules = fs.readFileSync(repo('docs', 'build-module-reference.js'), 'utf8');
    expect(modules).toMatch(/require\('\.\/module-data'\)/);
  });
});

describe('the combined Word edition', () => {
  const docx = repo('docs', 'Agency-Care-Manual.docx');
  const gen = fs.readFileSync(repo('docs', 'build-manual-docx.js'), 'utf8');

  it('exists and is a real Word file', () => {
    expect(fs.existsSync(docx)).toBe(true);
    const buf = fs.readFileSync(docx);
    // PK zip magic, and big enough to be the whole book rather than an empty shell
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(buf.length).toBeGreaterThan(20_000);
  });

  it('is built from the same two data modules as the HTML books', () => {
    // not converted from the HTML: there is no pandoc or LibreOffice on this machine, and a
    // conversion would carry <h2> tags instead of Word headings - no navigation pane, no contents
    expect(gen).toMatch(/require\('\.\/module-data'\)/);
    expect(gen).toMatch(/require\('\.\/menu-data'\)/);
  });

  it('strips HTML out of DESCRIPTIONS, LABELS and HEADINGS alike', () => {
    // the labels carry entities too - "Rules &amp; Regulations" printed literally in Word until
    // text() was applied to them as well, and an entity in a heading also lands in the contents
    expect(gen).toMatch(/para\(text\(label\)/);
    expect(gen).toMatch(/new TextRun\(text\(t\)\)/);
  });

  it('keeps the table columns summing to the printable width', () => {
    // docx-js needs columnWidths and each cell width to agree, in DXA; a mismatch runs the table
    // off the page, and PERCENTAGE breaks in Google Docs
    const cols = /const COLS = \[([\d, ]+)\]/.exec(gen);
    const content = /const CONTENT_W = (\d+)/.exec(gen);
    expect(cols).toBeTruthy();
    expect(content).toBeTruthy();
    const sum = cols![1].split(',').map((n) => Number(n.trim())).reduce((a, b) => a + b, 0);
    expect(sum).toBe(Number(content![1]));
  });

  it('sets US Letter explicitly, because docx-js defaults to A4', () => {
    expect(gen).toMatch(/size: \{ width: 12240, height: 15840 \}/);
  });
});

describe('one menu reader, used by every edition', () => {
  it('both generators read docs/menu-data.js rather than parsing Layout.tsx twice', () => {
    // a second copy of the brace-balanced parser would drift, and the first thing to drift would
    // be which screens an administrator alone can reach
    for (const f of ['build-role-manuals.js', 'build-manual-docx.js']) {
      expect(fs.readFileSync(repo('docs', f), 'utf8')).toMatch(/require\('\.\/menu-data'\)/);
    }
    const reader = fs.readFileSync(repo('docs', 'menu-data.js'), 'utf8');
    expect(reader).toMatch(/function items/);
    expect(reader).toMatch(/module\.exports = \{ managerGroups, salesNav, staffNav, ADMIN_ONLY, COUNT/);
  });
});

describe('they are in English, like the application', () => {
  for (const [name, html] of [['system', SYSTEM], ['admin', ADMIN], ['manager', MANAGER], ['sales', SALES], ['staff', STAFF]] as const) {
    it(`book ${name} has no Thai text and no unresolved label key`, () => {
      // i18n.tsx holds Thai first and English second, so resolving a t() key by the FIRST match
      // would quietly fill an English book with Thai labels
      expect(html).not.toMatch(/[฀-๿]/);
      expect(html).not.toMatch(/t:nav\./);
    });
  }
});

import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { QUOTA_CATEGORIES } from '../src/deals/sold-deal.rules';
import {
  DEMAND_CATEGORIES, QUOTA_UNSPECIFIED, barIndexFor, buildDemand,
} from '../src/crm360/demand';

/**
 * The CRM 360 Demand chart: one list, and bars that add up (2026-10-06).
 *
 * Five copies of the quota list lived in the repo, in two different orders. The two that fed this
 * chart - a literal in crm360.service for the bar INDEX, a literal in Crm360FlowPage for the bar
 * NAME and COLOUR - happened to match, so the legend was correct by coincidence rather than by
 * construction.
 *
 * Two defects did not need any future edit to be real:
 *   - a visit with a project but no recognised quota counted in the project total and in no bar, so
 *     the bars summed to LESS than the "N interested" figure printed next to them, silently;
 *   - the page read `quotaCats[i].c`, so a sixth category from the server was `undefined.c` - a
 *     thrown TypeError, not a wrong colour.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8');
const sumOf = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);

describe('one list, derived rather than retyped', () => {
  it('ends with the catch-all and holds every stored quota value before it', () => {
    expect(DEMAND_CATEGORIES.slice(0, QUOTA_CATEGORIES.length)).toEqual([...QUOTA_CATEGORIES]);
    expect(DEMAND_CATEGORIES[DEMAND_CATEGORIES.length - 1]).toBe(QUOTA_UNSPECIFIED);
  });

  it('the service no longer keeps its own copy', () => {
    const src = SRC('api', 'src', 'crm360', 'crm360.service.ts');
    expect(src).not.toContain('QUOTA_CATS');
    expect(src).toContain('buildDemand(visits)');
  });

  it('the page takes the legend names from the server, not from a literal', () => {
    const src = SRC('web', 'src', 'pages', 'Crm360FlowPage.tsx');
    // The names are the half that must not be a second list; the colours stay a frontend choice.
    expect(src).toContain("data?.demand?.categories ?? []");
    expect(src).not.toContain("{ n: 'Thai Quota'");
  });

  it('the page can no longer index past its palette', () => {
    // `quotaCats[i].c` threw on a 6th bar and blanked the whole dashboard.
    const src = SRC('web', 'src', 'pages', 'Crm360FlowPage.tsx');
    expect(src).toContain('QUOTA_PALETTE[i % QUOTA_PALETTE.length]');
  });

  it('the dropdown Sales actually use offers the same values the chart knows', () => {
    // Order differs on purpose - that one is a menu - but an unknown VALUE would land every visit
    // using it in "Not specified".
    const src = SRC('web', 'src', 'api', 'officeVisits.ts');
    const list = /export const INTERESTED_QUOTA = \[(.+?)\]/s.exec(src);
    expect(list).not.toBeNull();
    const values = [...list![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(values.slice().sort()).toEqual([...QUOTA_CATEGORIES].sort());
  });
});

describe('which bar a visit lands in', () => {
  it('a recognised quota lands in its own bar', () => {
    QUOTA_CATEGORIES.forEach((q, i) => expect(barIndexFor(q)).toBe(i));
  });

  it('surrounding whitespace does not move it', () => {
    expect(barIndexFor('  Thai Quota  ')).toBe(0);
  });

  const lastBar = DEMAND_CATEGORIES.length - 1;
  it('a blank quota lands in "Not specified" instead of nowhere', () => {
    for (const v of [null, undefined, '', '   ']) expect(barIndexFor(v)).toBe(lastBar);
  });

  it('so does a value we do not know - the old spelling, for instance', () => {
    // 'Sub-Ing-Sis' was renamed to 'Sap-Ing-Sith' by a boot migration; before it ran, every visit
    // holding the old spelling vanished from the chart.
    expect(barIndexFor('Sub-Ing-Sis')).toBe(lastBar);
  });
});

describe('the bars add up to the number printed beside them', () => {
  it('every project, every time', () => {
    const d = buildDemand([
      { interestedProjects: ['Marina'], interestedQuota: 'Thai Quota' },
      { interestedProjects: ['Marina'], interestedQuota: 'Foreign Quota' },
      { interestedProjects: ['Marina'], interestedQuota: null },          // used to be dropped
      { interestedProjects: ['Marina'], interestedQuota: 'Sub-Ing-Sis' }, // used to be dropped
      { interestedProjects: ['Bay'], interestedQuota: 'Lease-hold' },
    ]);
    for (const p of d.projects) expect(sumOf(p.bars)).toBe(p.total);
    const marina = d.projects.find((p) => p.name === 'Marina')!;
    expect(marina.total).toBe(4);
    expect(marina.bars[DEMAND_CATEGORIES.length - 1]).toBe(2);
  });

  it('which is exactly what the old aggregation got wrong', () => {
    // The previous code, reinstated: `if (qi >= 0)` skipped the bar but not the total.
    const visits = [
      { interestedProjects: ['Marina'], interestedQuota: 'Thai Quota' },
      { interestedProjects: ['Marina'], interestedQuota: null },
    ];
    const OLD = ['Thai Quota', 'Thai Company', 'Sap-Ing-Sith', 'Lease-hold', 'Foreign Quota'];
    let oldTotal = 0;
    const oldBars = [0, 0, 0, 0, 0];
    for (const v of visits) {
      const qi = v.interestedQuota ? OLD.indexOf(v.interestedQuota) : -1;
      oldTotal += 1;
      if (qi >= 0) oldBars[qi] += 1;
    }
    expect(oldTotal).toBe(2);
    expect(sumOf(oldBars)).toBe(1); // the gap, with nothing on screen admitting it

    const now = buildDemand(visits).projects[0];
    expect(sumOf(now.bars)).toBe(now.total);
  });

  it('one bar per category, so the page never reads past the end', () => {
    const d = buildDemand([{ interestedProjects: ['Marina'], interestedQuota: 'Thai Quota' }]);
    expect(d.categories).toHaveLength(DEMAND_CATEGORIES.length);
    for (const p of d.projects) expect(p.bars).toHaveLength(DEMAND_CATEGORIES.length);
  });
});

describe('counting projects', () => {
  it('a visit listing the same project twice counts once', () => {
    const d = buildDemand([{ interestedProjects: ['Marina', 'Marina', ' Marina '], interestedQuota: 'Thai Quota' }]);
    expect(d.projects).toHaveLength(1);
    expect(d.projects[0].total).toBe(1);
  });

  it('a visit interested in two projects counts for both', () => {
    const d = buildDemand([{ interestedProjects: ['Marina', 'Bay'], interestedQuota: 'Thai Quota' }]);
    expect(d.projects.map((p) => p.total)).toEqual([1, 1]);
  });

  it('blank project names are not a project', () => {
    const d = buildDemand([{ interestedProjects: ['', '   ', 'Marina'], interestedQuota: 'Thai Quota' }]);
    expect(d.projects.map((p) => p.name)).toEqual(['Marina']);
  });

  it('keeps the busiest six, in order', () => {
    const visits = ['a', 'a', 'a', 'b', 'b', 'c', 'd', 'e', 'f', 'g']
      .map((p) => ({ interestedProjects: [p], interestedQuota: 'Thai Quota' }));
    const d = buildDemand(visits);
    expect(d.projects).toHaveLength(6);
    expect(d.projects.map((p) => p.name).slice(0, 2)).toEqual(['a', 'b']);
  });

  it('no visits means no projects, and the chart says so rather than drawing an empty grid', () => {
    expect(buildDemand([]).projects).toEqual([]);
    expect(SRC('web', 'src', 'pages', 'Crm360FlowPage.tsx'))
      .toContain('No interested project recorded {periodShort}');
  });
});

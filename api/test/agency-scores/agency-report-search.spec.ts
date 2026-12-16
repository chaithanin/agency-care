import { readFileSync } from 'fs';
import { join } from 'path';
import type { ActivityTag, Grade, Measure, ScoreRow } from '../../../web/src/utils/agencyScores';
import {
  CATEGORIES, EXAMPLES, NONE, NO_FILTER, QUICK_KEYS, categoryChoices, isFiltered, meets, placesOf, quickCounts, readQuery, readingOf, reportRows,
  suggestionsFor, totalsOf, type ReportFilter,
} from '../../../web/src/utils/agencyReportSearch';

/**
 * Agencies → Scores → Agency Report (owner, 2026-12-15, with a screenshot of the report): "be able to
 * search by category filter, with running number per performance, smart report search options".
 *
 * What this proves: a category filter keeps exactly the agencies it names, and the number beside each
 * choice is the number it then shows; an agency's place on a figure does not change when the list is
 * searched; the search box reads figures without emptying the list half-way through typing; and the
 * words on the page say what the list was narrowed by.
 */

const TAGS: Partial<Record<ActivityTag, string>> = { sold: 'Sold', visit: 'Visit', call: 'Call', brought_customer: 'Brought a customer' };
const TAISA = { employeeId: 'e-taisa', userId: 'u-taisa', name: 'Taisa' };
const HARRY = { employeeId: 'e-harry', userId: 'u-harry', name: 'Harry' };

interface Over {
  units?: number; sales?: number; customers?: number; calls?: number; visits?: number; projects?: string[]; sellers?: typeof TAISA[];
  province?: string; type?: string | null; tier?: string; grade?: Grade; score?: number; days?: number | null; focus?: boolean; tags?: ActivityTag[]; growth?: 'up' | 'down';
}
const row = (id: string, name: string, o: Over = {}): ScoreRow => ({
  id, code: `C-${id}`, name, active: true, level: 'C', tier: o.tier ?? 'gold', agencyType: o.type === undefined ? 'company' : o.type, nationality: '',
  province: o.province ?? '', zone: '', agencyManager: '', numSalesAgents: null, paidAds: false, sellsOurProjects: false, advertisesOurProjects: false,
  profileProjects: [], profileTags: '', isFocus: o.focus ?? false, sellers: o.sellers ?? [],
  figures: {
    units: o.units ?? 0, dealsWon: o.units ?? 0, salesValue: o.sales ?? 0, rentalValue: 0, projects: o.projects ?? [], lastSale: null,
    visits: o.visits ?? 0, lastVisit: null, calls: o.calls ?? 0, callText: 0, phoneCalls: 0, texts: 0, openPlans: 0, visitedUs: 0, customers: o.customers ?? 0,
  },
  previous: null, lastContact: null, daysSinceContact: o.days === undefined ? 3 : o.days, unitsUpToEnd: 0, tags: o.tags ?? [],
  score: {
    parts: { visits: 0, calls: 0, customers: 0, units: 0, growth: null, risk: 0 }, total: o.score ?? 10, grade: o.grade ?? 'D',
    growth: { previous: null, current: 0, change: null, status: o.growth ?? 'steady', points: null }, risk: { level: 0, label: 'Low', reasons: [] },
  },
  commission: { commission: 0, bonus: 0 }, lastReport: null,
});

const ROWS: ScoreRow[] = [
  row('1', 'Fortunerthai', { units: 8, sales: 38_000_000, customers: 17, calls: 6, visits: 2, projects: ['Love It', 'Impress Villa'], sellers: [TAISA], province: 'Chonburi', grade: 'A', score: 90, tags: ['sold', 'brought_customer', 'call', 'visit'] }),
  row('2', 'The Singh', { units: 5, sales: 13_000_000, customers: 49, calls: 11, projects: ['Love It'], sellers: [HARRY], province: 'chonburi ', grade: 'A', score: 85, tags: ['sold', 'brought_customer', 'call'] }),
  row('3', 'Home For You', { units: 4, sales: 12_000_000, customers: 6, calls: 11, projects: ['Love It'], sellers: [TAISA], province: 'Bangkok', type: 'freelance', grade: 'B', score: 60, tags: ['sold', 'brought_customer', 'call'], focus: true }),
  row('4', 'Asset Management', { customers: 65, calls: 33, visits: 4, sellers: [HARRY, TAISA], province: 'Rayong', tier: 'platinum', grade: 'B', score: 55, days: 45, tags: ['brought_customer', 'call', 'visit'], growth: 'down' }),
  row('5', 'Quiet Homes', { province: '', type: null, days: null }),
];
const f = (o: Partial<ReportFilter>): ReportFilter => ({ ...NO_FILTER, ...o });
const ids = (o: Partial<ReportFilter>, by: Measure = 'units') => reportRows(ROWS, f(o), by, TAGS).map((r) => r.id);

describe('filtering by category', () => {
  it('any of the choices picked in a category, and every category at once', () => {
    expect(ids({ picks: { seller: ['e-taisa'] } })).toEqual(['1', '3', '4']);
    expect(ids({ picks: { seller: ['e-taisa', 'e-harry'] } })).toEqual(['1', '2', '3', '4']);
    expect(ids({ picks: { seller: ['e-taisa'], project: ['love it'], type: ['freelance'] } })).toEqual(['3']);
    expect(ids({ picks: { grade: ['A', 'B'], tier: ['platinum'] } })).toEqual(['4']);
  });

  it('Activity needs every one picked, as on the Score List', () => {
    expect(ids({ picks: { activity: ['sold', 'visit'] } })).toEqual(['1']);
  });

  it('agencies with nothing recorded are a choice of their own', () => {
    expect(ids({ picks: { seller: [NONE] } })).toEqual(['5']);
    expect(ids({ picks: { area: [NONE], type: [NONE] } })).toEqual(['5']);
  });

  it('the same area written two ways is one choice', () => {
    const area = categoryChoices(ROWS, NO_FILTER, TAGS).area;
    expect(area.map((x) => [x.label, x.count])).toEqual([['Bangkok', 1], ['Chonburi', 2], ['Rayong', 1], ['No area', 1]]);
    expect(ids({ picks: { area: ['chonburi'] } })).toEqual(['1', '2']);
  });

  it('the number beside every choice is how many it then shows, whatever else is set', () => {
    for (const start of [f({}), f({ picks: { seller: ['e-taisa'] } }), f({ picks: { activity: ['call'] }, quick: ['sold'] }), f({ query: 'customers>5', picks: { grade: ['A'] } })]) {
      const choices = categoryChoices(ROWS, start, TAGS);
      for (const c of CATEGORIES) {
        for (const x of choices[c]) {
          // Activity adds to what is picked; the others count that choice alone
          const picked = c === 'activity' ? [...new Set([...(start.picks.activity ?? []), x.value])] : [x.value];
          expect([c, x.label, reportRows(ROWS, { ...start, picks: { ...start.picks, [c]: picked } }, 'units', TAGS).length]).toEqual([c, x.label, x.count]);
        }
      }
    }
  });

  it('a choice that would show nothing is still listed, with a 0', () => {
    expect(categoryChoices(ROWS, f({ picks: { seller: ['e-taisa'] } }), TAGS).type.find((x) => x.value === NONE)).toMatchObject({ count: 0 });
  });
});

describe('the place on each figure', () => {
  const places = placesOf(ROWS);

  it('runs 1, 2, 3 from the highest, on every figure; nothing has no place', () => {
    expect(['1', '2', '3', '4', '5'].map((id) => places.units.get(id))).toEqual([1, 2, 3, undefined, undefined]);
    expect(['1', '2', '3', '4', '5'].map((id) => places.customers.get(id))).toEqual([3, 2, 4, 1, undefined]);
  });

  it('a tie goes to the higher sales value, as in the list', () => {
    expect([places.calls.get('2'), places.calls.get('3')]).toEqual([2, 3]);
  });

  it('is the running number of the list when nothing is searched', () => {
    for (const by of ['units', 'salesValue', 'customers', 'calls', 'visits', 'score'] as Measure[]) {
      const list = reportRows(ROWS, NO_FILTER, by, TAGS);
      list.filter((r) => places[by].has(r.id)).forEach((r, i) => expect([by, r.id, places[by].get(r.id)]).toEqual([by, r.id, i + 1]));
    }
  });

  it('the page counts places over every agency of the period, not the ones found', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgencyScorePage.tsx'), 'utf8');
    expect(page).toContain('useMemo(() => placesOf(rows), [rows])');
    for (const m of ['units', 'salesValue', 'customers', 'calls', 'visits', 'visitedUs', 'score']) expect(page).toContain(`{place(r, '${m}')}`);
  });
});

describe('what the search box reads', () => {
  it('figures, with k and m, commas and the signs either way round', () => {
    expect(readQuery('units>2').conditions).toEqual([{ figure: 'units', op: '>', n: 2 }]);
    expect(readQuery('sales >= 10m').conditions).toEqual([{ figure: 'salesValue', op: '>=', n: 10_000_000 }]);
    expect(readQuery('sales value => ฿12,500,000').conditions).toEqual([{ figure: 'salesValue', op: '>=', n: 12_500_000 }]);
    expect(readQuery('commission<2.5k visited us=0').conditions).toEqual([{ figure: 'commission', op: '<', n: 2500 }, { figure: 'visitedUs', op: '=', n: 0 }]);
  });

  it('grades, "top 10", and the plain words left over', () => {
    expect(readQuery('chonburi grade a,b units>2 and top 10')).toMatchObject({ text: 'chonburi', grades: ['A', 'B'], top: 10, read: 'units>2 grade a,b top 10' });
    expect(readQuery('Sand and Sea')).toMatchObject({ text: 'Sand and Sea', conditions: [], grades: [], top: null });
    expect(readQuery('presales units').text).toBe('presales units');
  });

  it('a comparison still being typed is set aside, so the list never empties between keystrokes', () => {
    const typed = 'units>2';
    for (let i = 'units'.length + 1; i <= typed.length; i++) expect(ids({ query: typed.slice(0, i) }).length).toBeGreaterThan(0);
    expect(readQuery('units>')).toMatchObject({ text: '', conditions: [] });
    expect(readQuery('sales>10.')).toMatchObject({ text: '', conditions: [{ n: 10 }] });
  });

  it('finds by them', () => {
    expect(ids({ query: 'units>4' })).toEqual(['1', '2']);
    expect(ids({ query: 'customers>5 units=0' })).toEqual(['4']);
    expect(ids({ query: 'grade b taisa' })).toEqual(['3', '4']);
    expect(ids({ query: 'top 2 chonburi' }, 'customers')).toEqual(['2', '1']);
    expect(ids({ query: 'top 1 sales>1m' })).toEqual(['1']);
  });

  it('never contacted is longer ago than any number of days', () => {
    expect(ids({ query: 'days>30' })).toEqual(['4', '5']);
    expect(meets(ROWS[4], { figure: 'days', op: '<', n: 1000 })).toBe(false);
  });

  it('every example it offers is one it can read', () => {
    for (const e of EXAMPLES) {
      const q = readQuery(e.query);
      expect([e.query, q.text, q.conditions.length + q.grades.length + (q.top ?? 0) > 0]).toEqual([e.query, '', true]);
    }
  });
});

describe('suggestions and ready-made searches', () => {
  const choices = categoryChoices(ROWS, NO_FILTER, TAGS);

  it('an empty box shows what it can read', () => {
    expect(suggestionsFor('', choices, {}).map((s) => s.query)).toEqual(EXAMPLES.map((e) => e.query));
  });

  it('a word offers the categories it names; picking one leaves the figures typed beside it', () => {
    const [s] = suggestionsFor('units>2 tai', choices, {});
    expect(s).toMatchObject({ group: 'Seller', label: 'Taisa', count: 3, pick: { category: 'seller', value: 'e-taisa' }, query: 'units>2' });
    expect(suggestionsFor('love', choices, {}).map((x) => x.group)).toEqual(['Project sold']);
    expect(suggestionsFor('taisa', choices, { seller: ['e-taisa'] })).toEqual([]);
  });

  it('two names: the one being typed is offered, the other stays', () => {
    expect(suggestionsFor('home harr', choices, {})[0]).toMatchObject({ label: 'Harry', query: 'home' });
  });

  it('each ready-made search shows as many as it says, alone or together', () => {
    for (const start of [f({}), f({ quick: ['sold'] }), f({ picks: { seller: ['e-taisa'] } })]) {
      const counts = quickCounts(ROWS, start, TAGS);
      for (const k of QUICK_KEYS) expect([k, reportRows(ROWS, { ...start, quick: [...new Set([...start.quick, k])] }, 'units', TAGS).length]).toEqual([k, counts[k]]);
    }
    expect(ids({ quick: ['customersNoSale'] })).toEqual(['4']);
    expect(ids({ quick: ['quiet'] })).toEqual(['4', '5']);
    expect(ids({ quick: ['focus'] })).toEqual(['3']);
    expect(ids({ quick: ['falling'] })).toEqual(['4']);
  });
});

describe('what the page says it found', () => {
  it('names everything the list was narrowed by', () => {
    const filter = f({ query: 'chonburi sales>10m top 5', picks: { seller: ['e-taisa', 'e-harry'], activity: ['sold', 'call'] }, quick: ['focus'], activeOnly: true });
    expect(readingOf(filter, categoryChoices(ROWS, filter, TAGS), 'units')).toEqual([
      'Seller: Taisa or Harry', 'Activity: Sold and Call', 'Focus List', 'Did something', 'Sales value more than ฿10,000,000', '“chonburi”', 'Top 5 by units sold',
    ]);
    expect([isFiltered(filter), isFiltered(NO_FILTER), isFiltered(f({ picks: { seller: [] } }))]).toEqual([true, false, false]);
    expect(readingOf(NO_FILTER, categoryChoices(ROWS, NO_FILTER, TAGS), 'units')).toEqual([]);
  });

  it('adds up the agencies found', () => {
    expect(totalsOf(reportRows(ROWS, f({ picks: { seller: ['e-taisa'] } }), 'units', TAGS))).toEqual({
      agencies: 3, units: 12, salesValue: 50_000_000, customers: 88, calls: 50, visits: 6, visitedUs: 0, grades: { A: 1, B: 2, C: 0, D: 0 },
    });
  });
});

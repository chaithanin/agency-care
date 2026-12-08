import { readFileSync } from 'fs';
import { join } from 'path';
// The rules themselves, imported and run. `planQuery.ts` and `todayVisits.ts` import nothing but
// types so this is possible: the api jest config cannot load anything that reaches
// `web/src/api/client.ts`, which reads `import.meta.env`.
import {
  MAX_EMPLOYEE_IDS, planQueryFromUrl, planQueryToParams, visitTileDrillDown,
} from '../../../web/src/api/planQuery';
import {
  VISIT_STATUS_NAMES, VISIT_TILES, type VisitTile, visitFigures, visitTileMatches,
} from '../../../web/src/api/todayVisits';
import { PLAN_CATEGORIES } from '../../../web/src/utils/planCategory';

/**
 * `/plans` opens the days its URL names, and the Dashboard's visit figures can open out (2026-11-11).
 *
 * ── What was wrong ─────────────────────────────────────────────────────────
 *
 * `PlansPage` had no `useSearchParams` at all. It seeded `dateFrom` to `businessDaysAgo(2)` and
 * `dateTo` to `businessToday()` and ignored the query string, so `/plans?from=X&to=Y` opened a
 * three-day window whatever X and Y said. `DashboardTodayVisits` had already found this and left
 * its figures un-clickable rather than ship a destination that disagreed with them — the right
 * call about the wrong screen.
 *
 * ── What is worth pinning, beyond "it reads the URL now" ───────────────────
 *
 *   1. A BROKEN range must not produce an empty list. `from > to` answers 200 with no rows on this
 *      codebase, and an empty list of visits reads as a business fact, not as a bad link. So the
 *      ends are swapped. A malformed end falls back on its own, without discarding the good one.
 *   2. An UNKNOWN status is dropped, never forwarded. `listPlans` assigns it straight into
 *      `where.status`, where Prisma throws on an invalid enum member or matches nothing.
 *   3. The URL's status vocabulary is the WHOLE enum, and the same list in three places agrees.
 *      The picker used to offer five of the eight, so a URL carrying a legal sixth would have been
 *      handed to a Select with no matching option — MUI renders that blank while still filtering.
 *   4. `?tab=` survives a keystroke. `/plans` renders `ActivityPlanPage`, which reads `?tab=office`;
 *      rebuilding the query from scratch would drop it. The pair is the invariant, not either end.
 *   5. A figure opens as many rows as it counted (2026-12-08). The link carries the figure itself
 *      (`progress=`), and both pages ask the same `visitTileMatches`.
 *   6. The server's day range stays INCLUSIVE at both ends. The whole drill-down rests on
 *      `from=to=today` meaning that one day; `lte` → `lt` would make every such link empty.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const DEF = { from: '2026-11-09', to: '2026-11-11' };

describe('planQueryFromUrl — the date range', () => {
  it('takes both ends from the URL when they are ISO days', () => {
    const q = planQueryFromUrl('?from=2026-10-01&to=2026-10-31', DEF);
    expect([q.from, q.to]).toEqual(['2026-10-01', '2026-10-31']);
  });

  it('falls back to the page defaults when the URL says nothing', () => {
    const q = planQueryFromUrl('', DEF);
    expect([q.from, q.to]).toEqual([DEF.from, DEF.to]);
  });

  it('falls back PER END, so one malformed day does not discard the other', () => {
    // A bad `from` keeps the good `to`, and vice versa.
    const a = planQueryFromUrl('?from=last+tuesday&to=2026-11-10', DEF);
    expect([a.from, a.to]).toEqual([DEF.from, '2026-11-10']);
    const b = planQueryFromUrl('?from=2026-10-01&to=last+tuesday', DEF);
    expect([b.from, b.to]).toEqual(['2026-10-01', DEF.to]);
    // A real date in the wrong shape is still rejected: `new Date('31/10/2026')` is Invalid Date,
    // and an invalid bound makes every row fail the comparison.
    expect(planQueryFromUrl('?from=31/10/2026&to=2026-11-10', DEF).from).toBe(DEF.from);
    expect(planQueryFromUrl('?from=2026-10&to=2026-11-10', DEF).from).toBe(DEF.from);
  });

  it('SWAPS a backwards range instead of passing it through', () => {
    // The documented trap: `from > to` returns 200 and an empty list, which reads as "nobody
    // visited anyone that week". A range too wide is visibly wrong; an empty one is not.
    const q = planQueryFromUrl('?from=2026-10-31&to=2026-10-01', DEF);
    expect([q.from, q.to]).toEqual(['2026-10-01', '2026-10-31']);
  });

  it('applies the fallback BEFORE the swap, so a defaulted end can be the one that moves', () => {
    // Surprising enough to pin. `?from=garbage&to=2026-10-31` defaults `from` to today-2, which is
    // AFTER the 31 Oct the caller named — so the swap fires and the window becomes 31 Oct → today-2.
    // That is deliberate: the day the caller actually named stays inside the range, and the range is
    // never handed to the server backwards. Ordering them the other way round would have left an
    // inverted range whenever one end was unreadable.
    const q = planQueryFromUrl('?from=last+tuesday&to=2026-10-31', DEF);
    expect([q.from, q.to]).toEqual(['2026-10-31', DEF.from]);
    expect(q.from <= '2026-10-31' && '2026-10-31' <= q.to).toBe(true);
  });

  it('never returns a backwards range, whatever the URL says', () => {
    const urls = [
      '', '?from=2026-10-31&to=2026-10-01', '?from=last+tuesday&to=2026-10-31',
      '?to=2026-01-01', '?from=2027-12-31', '?from=2026-11-11&to=2026-11-11',
      '?from=&to=', '?from=2026-10&to=31/10/2026',
    ];
    for (const u of urls) {
      const q = planQueryFromUrl(u, DEF);
      expect(q.from <= q.to).toBe(true);
    }
    // Control: these inputs really do exercise the swap, so the loop is not passing on eight
    // already-ordered ranges.
    expect(planQueryFromUrl('?from=2026-10-31&to=2026-10-01', DEF).from).toBe('2026-10-01');
  });

  it('leaves a single-day range alone — that is what every drill-down sends', () => {
    const q = planQueryFromUrl('?from=2026-11-11&to=2026-11-11', DEF);
    expect([q.from, q.to]).toEqual(['2026-11-11', '2026-11-11']);
  });
});

describe('planQueryFromUrl — status, sellers, search', () => {
  it('keeps a status that is a real VisitStatus member', () => {
    expect(planQueryFromUrl('?status=done', DEF).status).toBe('done');
  });

  it('accepts EVERY member of the enum, not just the five the picker used to offer', () => {
    for (const s of VISIT_STATUS_NAMES) {
      expect(planQueryFromUrl(`?status=${s}`, DEF).status).toBe(s);
    }
    // The three that were unreachable before, named so this cannot pass on an empty list.
    expect(VISIT_STATUS_NAMES).toContain('waiting_confirmation');
    expect(VISIT_STATUS_NAMES).toContain('on_route');
    expect(VISIT_STATUS_NAMES).toContain('postponed');
  });

  it('drops a status the server would refuse, rather than forwarding it', () => {
    // `completed` and `no_show` are Appointment statuses; a VisitPlan can never hold one.
    expect(planQueryFromUrl('?status=completed', DEF).status).toBe('');
    expect(planQueryFromUrl('?status=no_show', DEF).status).toBe('');
    expect(planQueryFromUrl('?status=DONE', DEF).status).toBe('');
    expect(planQueryFromUrl('?status=', DEF).status).toBe('');
  });

  it('splits, trims and de-duplicates the seller list, and caps it where the export caps it', () => {
    expect(planQueryFromUrl('?employeeIds=e1,+e2+,,e1', DEF).employeeIds).toEqual(['e1', 'e2']);
    const many = Array.from({ length: MAX_EMPLOYEE_IDS + 5 }, (_, i) => `e${i}`);
    expect(planQueryFromUrl(`?employeeIds=${many.join(',')}`, DEF).employeeIds)
      .toHaveLength(MAX_EMPLOYEE_IDS);
    expect(planQueryFromUrl('', DEF).employeeIds).toEqual([]);
  });

  it('carries actionType and search through', () => {
    const q = planQueryFromUrl('?actionType=visit&search=blue+horizon', DEF);
    expect(q.actionType).toBe('visit');
    expect(q.search).toBe('blue horizon');
  });

  it('reads a URLSearchParams as readily as a string', () => {
    const q = planQueryFromUrl(new URLSearchParams({ from: '2026-01-02', to: '2026-01-03' }), DEF);
    expect([q.from, q.to]).toEqual(['2026-01-02', '2026-01-03']);
  });
});

describe('planQueryToParams', () => {
  const base = { from: '2026-11-01', to: '2026-11-11', status: '', actionType: '', employeeIds: [] as string[], category: '', progress: '' as const, search: '' };

  it('keeps ?tab= and anything else it does not own', () => {
    const out = planQueryToParams(base, new URLSearchParams('tab=office&open=xyz'));
    expect(out.get('tab')).toBe('office');
    expect(out.get('open')).toBe('xyz');
    expect(out.get('from')).toBe('2026-11-01');
  });

  it('writes from/to even at their defaults — the default range is RELATIVE', () => {
    const out = planQueryToParams(base, new URLSearchParams());
    expect(out.get('from')).toBe('2026-11-01');
    expect(out.get('to')).toBe('2026-11-11');
  });

  it('removes a filter that is cleared, instead of leaving status= in the URL', () => {
    const was = new URLSearchParams('status=done&search=blue&employeeIds=e1&actionType=visit&category=we_visit&progress=missing');
    const out = planQueryToParams(base, was);
    for (const k of ['status', 'search', 'employeeIds', 'actionType', 'category', 'progress']) expect(out.get(k)).toBeNull();
    // Control: the same call DOES write them when they are set, so the assertions above are about
    // clearing and not about a function that writes nothing.
    const set = planQueryToParams(
      { ...base, status: 'done', search: ' blue ', employeeIds: ['e1', 'e2'], actionType: 'visit' },
      new URLSearchParams(),
    );
    expect(set.get('status')).toBe('done');
    expect(set.get('search')).toBe('blue');
    expect(set.get('employeeIds')).toBe('e1,e2');
    expect(set.get('actionType')).toBe('visit');
  });

  it('round-trips: what it writes is what it reads back', () => {
    const q = { from: '2026-02-01', to: '2026-02-28', status: 'on_route', actionType: 'call', employeeIds: ['e9'], category: 'we_visit', progress: 'missing' as const, search: 'x' };
    expect(planQueryFromUrl(planQueryToParams(q, new URLSearchParams()), DEF)).toEqual(q);
  });
});

describe('visitTileDrillDown', () => {
  const DAY = '2026-11-11';
  const row = (status: string, worked: boolean, reportState: string, extra: object = {}) => ({ status, worked, reportState, ...extra }) as any;
  /** One of every kind: made and written, made and not written, a call made whose status still reads Pending. */
  const ROWS = [
    row('done', true, 'written', { workflowTemplate: 'routine_visit' }),
    row('done', true, 'missing', { workflowTemplate: 'routine_visit' }),
    row('pending', true, 'missing', { workflowTemplate: 'call_appointment', communicationType: 'call' }),
    row('pending', false, 'waiting', { workflowTemplate: 'call_appointment' }),
    row('confirmed', false, 'missing', { workflowTemplate: 'agency_visits_us' }),
    row('cancelled', false, 'cancelled', { workflowTemplate: 'routine_visit' }),
  ];
  const opened = (href: string) => planQueryFromUrl(href.replace(/^[^?]*/, ''), DEF);

  it('opens the whole day when no tile is picked', () => {
    const d = visitTileDrillDown(null, DAY);
    expect(d.href).toBe(`/plans?from=${DAY}&to=${DAY}`);
    expect(d.label).toBe('Open today in Activity Plan');
  });

  it('every tile opens exactly the rows it counted: the same day, the same rule', () => {
    const figures = visitFigures(ROWS);
    for (const tile of VISIT_TILES) {
      const q = opened(visitTileDrillDown(tile, DAY).href);
      expect([q.from, q.to, q.progress]).toEqual([DAY, DAY, tile]);
      // Activity Plan filters with the progress it read from the URL
      const listed = ROWS.filter((r) => visitTileMatches(q.progress as VisitTile, r));
      expect([tile, listed.length]).toEqual([tile, figures[tile]]);
      expect(listed.length).toBeGreaterThan(0); // control: no 0 = 0
    }
  });

  it('never carries a status: "made" is not one status, and a status would hide rows of the figure', () => {
    for (const tile of VISIT_TILES) expect(visitTileDrillDown(tile, DAY).href).not.toContain('status=');
  });

  it('takes the category of the card along, and a category nobody knows is dropped', () => {
    for (const c of PLAN_CATEGORIES) {
      expect(opened(visitTileDrillDown('done', DAY, c.key).href)).toMatchObject({ category: c.key, progress: 'done' });
    }
    expect(planQueryFromUrl('?category=nonsense&progress=nonsense', DEF)).toMatchObject({ category: '', progress: '' });
  });
});

describe('the status vocabulary exists once, in three agreeing places', () => {
  const strip = (t: string) => t.replace(/\/\/.*$/gm, '');

  /** Anchor: the imported list is real code, not a parse, so a failed parse cannot match it. */
  it('the web list is the eight enum members', () => {
    expect(VISIT_STATUS_NAMES).toHaveLength(8);
    expect(new Set(VISIT_STATUS_NAMES).size).toBe(8);
  });

  it('agrees with prisma/schema.prisma', () => {
    const schema = readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
    const block = /enum VisitStatus \{([^}]*)\}/.exec(schema);
    expect(block).not.toBeNull();
    const members = strip(block![1]).split('\n').map((l) => l.trim()).filter(Boolean);
    expect(members).toHaveLength(8); // control: the parse found the block, not an empty string
    expect(new Set(members)).toEqual(new Set(VISIT_STATUS_NAMES));
  });

  it("agrees with the server's VISIT_STATUS_VALUES", () => {
    const ctrl = readFileSync(repo('api', 'src', 'appointment', 'appointment.controller.ts'), 'utf8');
    const block = /const VISIT_STATUS_VALUES = new Set\(\[([\s\S]*?)\]\)/.exec(ctrl);
    expect(block).not.toBeNull();
    const members = block![1].split(',').map((s) => s.replace(/['"\s]/g, '')).filter(Boolean);
    expect(members).toHaveLength(8); // control
    expect(new Set(members)).toEqual(new Set(VISIT_STATUS_NAMES));
  });
});

describe('the screens behind the helpers', () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const PLANS = strip(readFileSync(repo('web', 'src', 'pages', 'PlansPage.tsx'), 'utf8'));
  const DASH = strip(readFileSync(repo('web', 'src', 'components', 'DashboardTodayVisits.tsx'), 'utf8'));
  const VISIT_SVC = strip(readFileSync(repo('api', 'src', 'visit', 'visit.service.ts'), 'utf8'));

  it('PlansPage seeds its filters from the URL and no longer from the defaults alone', () => {
    expect(PLANS).toContain('planQueryFromUrl(params');
    expect(PLANS).toContain('useState(q0.from)');
    expect(PLANS).toContain('useState(q0.to)');
    // The pair: it also writes them back, replacing rather than pushing.
    expect(PLANS).toContain('planQueryToParams');
    expect(PLANS).toContain('{ replace: true }');
    // and the bare defaults are gone from the two date states — paired with the positives above so
    // a mis-anchored search cannot make this vacuous.
    expect(PLANS).not.toContain('useState(defaultFromStr())');
    expect(PLANS).not.toContain('useState(todayStr())');
  });

  it('PlansPage offers every status in its picker, from the shared list', () => {
    expect(PLANS).toContain('VISIT_STATUS_NAMES.map');
    expect(PLANS).not.toContain("'pending','confirmed','done','rescheduled','cancelled'");
  });

  it('the Dashboard card renders the drill-down, not merely imports it', () => {
    expect(DASH).toContain('visitTileDrillDown(tile, businessToday(), category)');
    expect(DASH).toContain('to={drill.href}');
    expect(DASH).toContain('{drill.label}');
  });

  it('listPlans keeps the day range inclusive at both ends', () => {
    // from=to=today is every drill-down's shape, and `planDate` is a calendar-day column, so `lte`
    // is correct here and `lt` would empty every one of those links.
    const i = VISIT_SVC.indexOf('if (params.date)');
    expect(i).toBeGreaterThan(-1);
    const range = VISIT_SVC.slice(i, VISIT_SVC.indexOf('if (params.actionType)', i));
    expect(range).toContain('.gte = new Date(params.from)');
    expect(range).toContain('.lte = new Date(params.to)');
    expect(range).not.toContain('.lt =');
  });
});

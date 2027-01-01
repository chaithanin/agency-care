import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import {
  PAGE_KEY_MAX, PAGE_VISIT_READERS, SAME_VISIT_SECONDS, bangkokDay, byLatest, dayOk, pageKeyOk, visitRange,
} from '../../src/page-visits/page-visits.rules';
import { PAGE_VISIT_MIGRATION_STATEMENTS, applyPageVisitMigrations } from '../../src/page-visits/page-visits.migrations';
import { PageVisitsService } from '../../src/page-visits/page-visits.service';
import { PageVisitsController } from '../../src/page-visits/page-visits.controller';
import {
  QUICK_RANGES, addDays, bangkokTime, bangkokToday, dayText, historyParams, orderedDays, pageKeyOf, pageNameOf, quickOf,
  quickRange, rangeText, timesText, visitMatches, type VisitRow,
} from '../../../web/src/utils/activityHistory';

/**
 * Activities (owner, 2027-01-02, on the Content Planner): "add button of notifications to see all
 * activities ... Each page can see his activities, which user enters it and which activities he did,
 * so we can see our teams' activities and productivity, how often, times, dates they enter it. The
 * activities window needs a search box with keywords ... or from dates to dates or some date. Smart
 * easy professional view list; if we click on activities it can open the activity and we can update
 * it". The table page_visits was approved that day ("Yes, add page_visits (Recommended)"), for every
 * page at once ("Every page at once").
 */
const root = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');
const drawer = read('web', 'src', 'components', 'ActivityHistoryDrawer.tsx');
const hook = read('web', 'src', 'hooks', 'usePageVisit.ts');
const layout = read('web', 'src', 'components', 'Layout.tsx');
const planner = read('web', 'src', 'pages', 'marketing', 'ContentPlannerPage.tsx');
const schema = read('api', 'prisma', 'schema.prisma');

/** Every routed path of App.tsx, with its params filled in the way real addresses carry them. */
function routedPaths(): string[] {
  const app = read('web', 'src', 'App.tsx');
  const paths = [...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== '*');
  return [...new Set(paths)].map((p) => p.replace(/:[A-Za-z]+/g, 'cm5x9k2q0000abcd'));
}

describe('the page a path is', () => {
  it('keeps the page and takes the records out', () => {
    expect(pageKeyOf('/marketing/content')).toBe('/marketing/content');
    expect(pageKeyOf('/agencies/cm5x9k2q0000abcd')).toBe('/agencies/:id');
    expect(pageKeyOf('/agencies/cm5x9k2q0000abcd/visits')).toBe('/agencies/:id/visits');
    expect(pageKeyOf('/customers/0812345678')).toBe('/customers/:id');
    expect(pageKeyOf('/customers/%E0%B8%AA%E0%B8%A1')).toBe('/customers/:id');
    expect(pageKeyOf('/Deals/ABC')).toBe('/:id/:id');
    expect(pageKeyOf('/')).toBe('/');
    expect(pageKeyOf('')).toBe('/');
    // at most four parts
    expect(pageKeyOf('/a/b/c/d/e/f')).toBe('/a/b/c/d');
  });

  it('every page of the app gives a key the server keeps', () => {
    const paths = routedPaths();
    expect(paths.length).toBeGreaterThan(150);
    for (const p of paths) {
      const key = pageKeyOf(p);
      expect([p, pageKeyOk(key)]).toEqual([p, key]);
      expect(key.length).toBeLessThanOrEqual(PAGE_KEY_MAX);
      // no part of a real record is kept
      expect(key).not.toContain('cm5x9k2q0000abcd');
    }
  });

  it('the server refuses anything else', () => {
    for (const bad of [null, 1, '', 'marketing', '/Marketing', '/a b', '/a?x=1', '/a/%20', '/' + 'a'.repeat(PAGE_KEY_MAX), '/a//b', '/:idx']) {
      expect(pageKeyOk(bad)).toBeNull();
    }
    expect(pageKeyOk(' /marketing/content ')).toBe('/marketing/content');
    expect(pageKeyOk('/agencies/:id')).toBe('/agencies/:id');
  });

  it('is named as the History labels name it', () => {
    expect(pageNameOf('/marketing/content')).toBe('Content planner');
    expect(pageNameOf('/agencies/:id')).toBe('Agencies (a record)');
    expect(pageNameOf('/agencies')).toBe('Agencies');
  });
});

describe('the days a list covers', () => {
  const now = new Date('2027-01-01T18:30:00Z'); // 01:30 on 2 January in Bangkok

  it('is Bangkok days', () => {
    expect(bangkokDay(now)).toBe('2027-01-02');
    expect(bangkokToday(now)).toBe('2027-01-02');
    expect(addDays('2027-01-02', -6)).toBe('2026-12-27');
  });

  it('the quick choices, and which one a pair of days is', () => {
    expect(QUICK_RANGES.map((r) => r.label)).toEqual(['Today', 'Yesterday', '7 days', '30 days', 'Any time']);
    expect(quickRange('today', now)).toEqual({ from: '2027-01-02', to: '2027-01-02' });
    expect(quickRange('yesterday', now)).toEqual({ from: '2027-01-01', to: '2027-01-01' });
    expect(quickRange('week', now)).toEqual({ from: '2026-12-27', to: '2027-01-02' });
    expect(quickRange('month', now)).toEqual({ from: '2026-12-04', to: '2027-01-02' });
    expect(quickRange('any', now)).toEqual({ from: '', to: '' });
    expect(quickOf('2026-12-27', '2027-01-02', now)).toBe('week');
    expect(quickOf('', '', now)).toBe('any');
    expect(quickOf('2026-12-01', '2026-12-05', now)).toBeNull();
  });

  it('from and to in either order, or one day alone ("or some date")', () => {
    expect(orderedDays('2027-01-05', '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-05' });
    expect(orderedDays('2027-01-05', '')).toEqual({ from: '2027-01-05', to: '2027-01-05' });
    expect(orderedDays('', '2027-01-05')).toEqual({ from: '2027-01-05', to: '2027-01-05' });
    expect(orderedDays('', '')).toEqual({ from: '', to: '' });
    expect(rangeText('', '')).toBe('Any time');
    expect(rangeText('2027-01-02', '2027-01-02')).toBe('2 Jan 2027');
    expect(rangeText('2026-12-27', '2027-01-02')).toBe('27 Dec 2026 – 2 Jan 2027');
    expect(rangeText('2027-01-01', '2027-01-07')).toBe('1 Jan – 7 Jan 2027');
  });

  it('the server: 30 days by default, never more than a year, never backwards', () => {
    expect(visitRange(undefined, undefined, now)).toEqual({ from: '2026-12-04', to: '2027-01-02' });
    expect(visitRange('2027-01-02', '2027-01-02', now)).toEqual({ from: '2027-01-02', to: '2027-01-02' });
    expect(visitRange('2020-01-01', '2027-01-02', now)).toEqual({ from: '2026-01-02', to: '2027-01-02' });
    expect(visitRange('2027-01-09', '2027-01-02', now)).toEqual({ from: '2027-01-02', to: '2027-01-02' });
    expect(visitRange('2027-02-30', 'soon', now)).toEqual({ from: '2026-12-04', to: '2027-01-02' });
    expect(dayOk('2027-02-28')).toBe('2027-02-28');
    expect(dayOk('2027-02-29')).toBeNull();
  });

  it('the actions list is asked for the same days', () => {
    const p = historyParams({ scope: 'all', page: null, limit: 30, offset: 0, from: '2027-01-01', to: '2027-01-02' });
    expect(p).toMatchObject({ from: '2027-01-01', to: '2027-01-02' });
    expect(historyParams({ scope: 'all', page: null, limit: 30, offset: 0 })).not.toHaveProperty('from');
  });

  it('times and counts read plainly', () => {
    expect(dayText('2027-01-02')).toBe('Sat 2 Jan');
    expect(bangkokTime('2027-01-01T17:44:00Z')).toBe('00:44');
    expect(timesText(1)).toBe('once');
    expect(timesText(12)).toBe('12 times');
  });
});

describe('the visit list search', () => {
  const rows: VisitRow[] = [
    { person: { id: 'u1', name: 'Nina Tan' }, page: '/marketing/content', visits: 4, days: 2, firstAt: null, lastAt: null },
    { person: { id: 'u2', name: 'Pook' }, page: '/agencies', visits: 1, days: 1, firstAt: null, lastAt: null },
  ];
  it('finds a person, a page by its name or its path', () => {
    expect(visitMatches(rows, 'nina').map((r) => r.person.id)).toEqual(['u1']);
    expect(visitMatches(rows, 'content planner').map((r) => r.person.id)).toEqual(['u1']);
    expect(visitMatches(rows, '/agencies').map((r) => r.person.id)).toEqual(['u2']);
    expect(visitMatches(rows, '  ')).toHaveLength(2);
    expect(visitMatches(rows, 'pook content')).toHaveLength(0);
  });

  it('the server lists the latest first', () => {
    const a = { lastAt: new Date('2027-01-02T01:00:00Z'), visits: 1, page: '/a' };
    const b = { lastAt: new Date('2027-01-02T02:00:00Z'), visits: 1, page: '/b' };
    const c = { lastAt: new Date('2027-01-02T02:00:00Z'), visits: 5, page: '/c' };
    expect(byLatest([a, b, c]).map((x) => x.page)).toEqual(['/c', '/b', '/a']);
  });
});

describe('the table: one new table, made at start-up, as approved', () => {
  it('mirrors the schema model', () => {
    const model = schema.match(/model PageVisit \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(model).toContain('@@map("page_visits")');
    expect(model).toContain('@@unique([userId, page, day])');
    expect(model).toContain('day     DateTime @db.Date');
    expect(model).toContain('onDelete: Cascade');
    expect(schema).toMatch(/auditLogs\s+AuditLog\[\]\n\s+pageVisits\s+PageVisit\[\]/);
    const sql = PAGE_VISIT_MIGRATION_STATEMENTS.join('\n');
    for (const col of ['"user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE', '"page" TEXT NOT NULL', '"day" DATE NOT NULL', '"visits" INTEGER NOT NULL DEFAULT 1', '"first_at" TIMESTAMP(3)', '"last_at" TIMESTAMP(3)']) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "page_visits_user_id_page_day_key" ON "page_visits"("user_id", "page", "day")');
  });

  it('only creates: no other table or row is touched, and it can run twice', () => {
    for (const s of PAGE_VISIT_MIGRATION_STATEMENTS) {
      expect(s).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS "page_visits/);
      // the foreign key's own ON DELETE / ON UPDATE aside
      expect(s.replace(/ON (DELETE|UPDATE) CASCADE/g, '')).not.toMatch(/\b(ALTER|DROP|DELETE|UPDATE|INSERT|TRUNCATE)\b/);
    }
  });

  it('runs every statement, in order, from the start-up', async () => {
    const ran: string[] = [];
    await applyPageVisitMigrations({ $executeRawUnsafe: async (s: string) => { ran.push(s); } });
    expect(ran).toEqual([...PAGE_VISIT_MIGRATION_STATEMENTS]);
    const prisma = read('api', 'src', 'prisma', 'prisma.service.ts');
    expect(prisma).toContain("import { applyPageVisitMigrations } from '../page-visits/page-visits.migrations';");
    expect(prisma).toMatch(/await applyPageVisitMigrations\(this\)\.then\(\(\) => this\.logger\.log\('Page visits table ready'\)\)\.catch\(/);
    expect(read('api', 'src', 'app.module.ts')).toMatch(/\n\s+PageVisitsModule,\n/);
  });
});

describe('a page opened is counted', () => {
  it('one statement: a row a person, page and Bangkok day; a quick repeat is not counted again', async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const prisma = { $executeRaw: async (parts: TemplateStringsArray, ...values: unknown[]) => { calls.push({ sql: parts.join('?'), values }); return 1; } };
    await new PageVisitsService(prisma as never).record('u1', '/marketing/content');
    expect(calls).toHaveLength(1);
    const { sql, values } = calls[0];
    expect(sql).toContain('INSERT INTO "page_visits"');
    expect(sql).toContain(`(now() AT TIME ZONE 'Asia/Bangkok')::date`);
    expect(sql).toContain('ON CONFLICT ("user_id", "page", "day") DO UPDATE SET');
    expect(sql).toMatch(/"visits" = CASE\s+WHEN "page_visits"\."last_at" < \(now\(\) AT TIME ZONE 'UTC'\) - \(\? \* interval '1 second'\)\s+THEN "page_visits"\."visits" \+ 1 ELSE "page_visits"\."visits" END/);
    expect(values.slice(1)).toEqual(['u1', '/marketing/content', SAME_VISIT_SECONDS]);
  });

  it('the controller: a made-up page is refused; someone in another person\'s account is not counted', async () => {
    const seen: string[] = [];
    const ctl = new PageVisitsController({ record: async (u: string, p: string) => { seen.push(`${u} ${p}`); } } as never);
    const me = { id: 'u1', isImpersonated: false } as never;
    await expect(ctl.record(me, 'marketing')).rejects.toBeInstanceOf(BadRequestException);
    await ctl.record({ id: 'u2', isImpersonated: true } as never, '/marketing/content');
    await ctl.record(me, '/marketing/content');
    expect(seen).toEqual(['u1 /marketing/content']);
  });

  it('only managers and administrators read the visits, like the audit log', () => {
    expect([...PAGE_VISIT_READERS]).toEqual(['manager', 'super_admin', 'admin']);
    const ctl = read('api', 'src', 'page-visits', 'page-visits.controller.ts');
    expect(ctl).toContain('@UseGuards(JwtAuthGuard)');
    expect(ctl.match(/@Get\((?:'days')?\)\s*@Roles\(\.\.\.PAGE_VISIT_READERS\)/g)).toHaveLength(2);
    expect(ctl.match(/@(Get|Post|Patch|Put|Delete)\(/g)).toEqual(['@Post(', '@Get(', '@Get(']);
  });

  it('the web app: every page through the Layout, after it settles, not while acting as someone else', () => {
    expect(layout).toContain("import { usePageVisit } from '../hooks/usePageVisit';");
    expect(layout).toMatch(/\n\s+usePageVisit\(\);\n/);
    expect(hook).toContain("api.post('/page-visits', { page }).catch(() => undefined)");
    expect(hook).toContain('const page = pageKeyOf(pathname);');
    expect(hook).toContain('if (!uid || acting) return undefined;');
    expect(hook).toContain('window.setTimeout(send, VISIT_AFTER_MS)');
    expect(hook).toContain('}, [pathname, uid, acting]);');
  });
});

describe('who opened a page: the list and one person\'s days', () => {
  const rows = [
    { userId: 'u1', _sum: { visits: 7 }, _count: { _all: 3 }, _min: { firstAt: new Date('2026-12-30T01:00:00Z') }, _max: { lastAt: new Date('2027-01-01T17:44:00Z') } },
    { userId: 'u2', _sum: { visits: 1 }, _count: { _all: 1 }, _min: { firstAt: new Date('2027-01-01T03:00:00Z') }, _max: { lastAt: new Date('2027-01-01T03:00:00Z') } },
  ];
  const fake = (groups = rows) => {
    const seen: Record<string, unknown> = {};
    const prisma = {
      pageVisit: {
        groupBy: async (a: unknown) => { seen.groupBy = a; return groups; },
        findMany: async (a: unknown) => { seen.findMany = a; return [{ page: '/marketing/content', day: new Date('2027-01-02T00:00:00Z'), visits: 3, firstAt: new Date('2027-01-01T17:10:00Z'), lastAt: new Date('2027-01-01T17:44:00Z') }]; },
      },
      user: {
        findMany: async (a: { where: { id?: unknown; name?: unknown } }) => {
          if (a.where.name) { seen.nameSearch = a; return [{ id: 'u1' }]; }
          return [{ id: 'u1', name: 'Nina', photoUrl: 'p.jpg', isActive: true }, { id: 'u2', name: 'Old', photoUrl: null, isActive: false }];
        },
      },
    };
    return { svc: new PageVisitsService(prisma as never), seen };
  };

  it('one page: each person, times, days, first and last, with their photo', async () => {
    const { svc, seen } = fake();
    const out = await svc.list({ page: '/marketing/content', from: '2026-12-27', to: '2027-01-02' });
    expect(seen.groupBy).toMatchObject({
      by: ['userId'],
      where: { day: { gte: new Date('2026-12-27T00:00:00Z'), lte: new Date('2027-01-02T00:00:00Z') }, page: '/marketing/content' },
      orderBy: { _max: { lastAt: 'desc' } },
    });
    expect(out).toMatchObject({ from: '2026-12-27', to: '2027-01-02', scope: 'page', page: '/marketing/content', totals: { visits: 8, people: 2 } });
    expect(out.rows[0]).toMatchObject({ person: { id: 'u1', name: 'Nina', photoUrl: 'p.jpg' }, visits: 7, days: 3 });
    expect(out.rows[1].person).toMatchObject({ id: 'u2', name: 'Old', former: true });
    expect(out).not.toHaveProperty('cut');
  });

  it('all pages: each person on each page; words find a name or a page', async () => {
    const { svc, seen } = fake(rows.map((r, i) => ({ ...r, page: i ? '/agencies' : '/marketing/content' })));
    const out = await svc.list({ scope: 'all', page: '/marketing/content', search: 'Nina' });
    expect((seen.groupBy as { by: string[] }).by).toEqual(['userId', 'page']);
    expect((seen.groupBy as { where: Record<string, unknown> }).where).not.toHaveProperty('page');
    expect((seen.groupBy as { where: { OR: unknown[] } }).where.OR).toEqual([{ userId: { in: ['u1'] } }, { page: { contains: 'nina' } }]);
    expect(seen.nameSearch).toMatchObject({ where: { name: { contains: 'Nina', mode: 'insensitive' } } });
    expect(out.scope).toBe('all');
    expect(out.rows.map((r) => r.page)).toEqual(['/marketing/content', '/agencies']);
  });

  it('says when the list was cut', async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ ...rows[1], userId: `u${i}` }));
    const { svc } = fake(many);
    const out = await svc.list({ page: '/marketing/content' });
    expect(out.cut).toBe(true);
    expect(out.rows).toHaveLength(500);
  });

  it('one person\'s days, newest first', async () => {
    const { svc, seen } = fake();
    const out = await svc.days({ userId: 'u1', page: '/marketing/content', from: '2027-01-01', to: '2027-01-02' });
    expect(seen.findMany).toMatchObject({ where: { userId: 'u1', page: '/marketing/content' }, orderBy: [{ day: 'desc' }, { lastAt: 'desc' }] });
    expect(out.days).toEqual([{ day: '2027-01-02', visits: 3, firstAt: new Date('2027-01-01T17:10:00Z'), lastAt: new Date('2027-01-01T17:44:00Z') }]);
    const all = await fake().svc.days({ userId: 'u1', scope: 'all' });
    expect(all.days[0]).toHaveProperty('page', '/marketing/content');
    expect((await fake().svc.days({})).days).toEqual([]);
  });
});

describe('the Activities window', () => {
  it('two lists: what they did, and who opened it', () => {
    expect(drawer).toContain('<Tab value="actions" label="What they did"');
    expect(drawer).toContain('<Tab value="visits" label="Who opened it"');
    expect(drawer).toContain("api.get<VisitList>('/page-visits', { params: visitParams() })");
    expect(drawer).toContain("api.get<{ days: VisitDay[] }>('/page-visits/days'");
    expect(drawer).toContain("{visitChip('page', 'This page')}");
    expect(drawer).toContain("{visitChip('all', 'All pages')}");
  });

  it('dates: quick choices and from / to, for both lists', () => {
    expect(drawer).toContain('{QUICK_RANGES.map((r) => (');
    expect(drawer).toMatch(/type="date" label="From"/);
    expect(drawer).toMatch(/type="date" label="To"/);
    expect(drawer).toContain('userId: person?.id, search, from: days.from, to: days.to,');
    expect(drawer).toContain('const visitFrom = days.from || addDays(bangkokToday(), -364);');
  });

  it('a person opens on their days and times, and on what they did', () => {
    expect(drawer).toContain('onClick={() => setVisitOf(r)}');
    expect(drawer).toContain('Days &amp; times ›');
    expect(drawer).toContain('onClick={() => actionsOf(visitOf)}');
    expect(drawer).toContain("setTab('actions');");
    expect(drawer).toMatch(/const \[visitOf, setVisitOf\] = usePageState<VisitRow \| null>\(`\$\{memo\}\.visitOf`, null, \{ step: true \}\);/);
    // an action still opens with its details, comments and record, to update it there
    expect(drawer).toContain('onClick={() => setOpened(r)}');
    expect(drawer).toContain("feedId={opened ? `au-${opened.id}` : null}");
  });

  it('the search finds people and pages in the visits too', () => {
    expect(drawer).toContain('const list = visitMatches(visits?.rows ?? [], text);');
    expect(drawer).toContain("placeholder={tab === 'actions' ? 'Customer, deal no., title or person' : 'Person or page'}");
  });

  it('is on every page from the top bar, and left of the Content Planner tabs', () => {
    expect(layout).toContain('<ActivityHistoryButton />');
    expect(drawer).toMatch(/aria-label="Activities" onClick=\{\(\) => setOpen\(true\)\}/);
    expect(planner).toContain("import { PageHistoryButton } from '../../components/ActivityHistoryDrawer';");
    expect(planner).toMatch(/<PageHistoryButton \/>\s*\{tabs\}/);
    expect(planner).toMatch(/\{tabs\}\s*<Box sx=\{\{ flexShrink: 0, pl: 1 \}\}><PageHistoryButton \/><\/Box>/);
  });
});

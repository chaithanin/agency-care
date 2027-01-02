import { readFileSync } from 'fs';
import { join } from 'path';
import { ConflictException } from '@nestjs/common';
import {
  SEO_RANKING_MIGRATION_STATEMENTS, SEO_WEEK_STATUS_STATEMENTS, applySeoRankingMigrations, seedKeywordId, seedKeywordsSql,
} from '../../src/seo-ranking/seo-ranking.migrations';
import { PrismaSeoRankingStore, fromDbDay, toDbDay } from '../../src/seo-ranking/seo-ranking.prisma-store';
import { MemorySeoRankingStore } from '../../src/seo-ranking/seo-ranking.memory-store';
import { seoRankingProviders } from '../../src/seo-ranking/seo-ranking.module';
import { GoogleSearchConsoleClient } from '../../src/seo-ranking/search-console.client';
import { SampleSearchConsoleClient } from '../../src/seo-ranking/search-console.sample';
import { KEYWORDS_FROM_FILE, SITE, normalizeKeyword, type KeywordResult } from '../../src/seo-ranking/seo-ranking.rules';
import { SEO_CLIENT } from '../../src/seo-ranking/seo-ranking.service';
import { SEO_STORE, type SeoWeekRow } from '../../src/seo-ranking/seo-ranking.store';

/**
 * The SEO report's two tables (owner, 2026-12-31: "Yes, add the 2 tables"): exactly what was approved,
 * nothing else; and the store over them, against a fake Prisma (no database here).
 */

const API = join(__dirname, '..', '..');
const SQL = SEO_RANKING_MIGRATION_STATEMENTS.join('\n');

describe('the start-up migration: exactly the approved change', () => {
  it('two new tables and their two unique indexes, nothing else', () => {
    expect(SQL.match(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)).toEqual([
      'CREATE TABLE IF NOT EXISTS "seo_keywords"',
      'CREATE TABLE IF NOT EXISTS "seo_ranking_weeks"',
    ]);
    expect(SQL.match(/CREATE (UNIQUE )?INDEX[^"]*"(\w+)"/g)).toEqual([
      'CREATE UNIQUE INDEX IF NOT EXISTS "seo_keywords_site_keyword_key"',
      'CREATE UNIQUE INDEX IF NOT EXISTS "seo_ranking_weeks_site_week_to_key"',
    ]);
    expect(SQL).toMatch(/"seo_keywords"\("site", "keyword"\)/);
    expect(SQL).toMatch(/"seo_ranking_weeks"\("site", "week_to"\)/);
    // additive only: no existing table or row is touched, and the only INSERT is into the new list; the one
    // later change, the status CHECK widened for imported weeks (owner, 2027-01-02), is in seo-import.spec.ts
    expect(SQL.replace(SEO_WEEK_STATUS_STATEMENTS.join('\n'), '')).not.toMatch(/ALTER TABLE|DROP |DELETE |UPDATE |TRUNCATE/i);
    expect(SQL.match(/INSERT INTO "(\w+)"/g)).toEqual(['INSERT INTO "seo_keywords"']);
    expect(SQL).not.toMatch(/REFERENCES|FOREIGN KEY/i);
  });

  it('the columns are the approved ones, in both tables', () => {
    const cols = (table: string) => {
      const body = SEO_RANKING_MIGRATION_STATEMENTS.find((s) => s.includes(`CREATE TABLE IF NOT EXISTS "${table}"`))!;
      return [...body.matchAll(/^\s+"(\w+)" /gm)].map((m) => m[1]);
    };
    expect(cols('seo_keywords')).toEqual(['id', 'site', 'keyword', 'sort_order', 'added_by_id', 'created_at']);
    expect(cols('seo_ranking_weeks')).toEqual([
      'id', 'site', 'week_from', 'week_to', 'prev_from', 'prev_to', 'status', 'error', 'rows', 'keyword_count', 'ran_at', 'run_by_id',
    ]);
    expect(SQL).toMatch(/"status" TEXT NOT NULL CHECK \("status" IN \('ready','failed'\)\)/);
    expect(SQL).toMatch(/"rows" JSONB NOT NULL DEFAULT '\[\]'/);
  });

  it('every statement can run again on the next start-up', () => {
    for (const s of SEO_RANKING_MIGRATION_STATEMENTS) {
      // the status CHECK: DROP ... IF EXISTS, and an ADD whose "already exists" is taken as done (seo-import.spec.ts)
      if (SEO_WEEK_STATUS_STATEMENTS.includes(s)) continue;
      expect(s).toMatch(/IF NOT EXISTS|ON CONFLICT DO NOTHING/);
    }
  });

  it('runs every statement once, in order: tables, indexes, then the seed', async () => {
    const ran: string[] = [];
    await applySeoRankingMigrations({ $executeRawUnsafe: async (sql: string) => { ran.push(sql); return 0; } });
    expect(ran).toEqual([...SEO_RANKING_MIGRATION_STATEMENTS]);
    expect(ran[ran.length - 1]).toMatch(/^INSERT INTO "seo_keywords"/);
  });

  it('a failing statement stops the rest and is reported to the caller', async () => {
    const ran: string[] = [];
    const db = { $executeRawUnsafe: async (sql: string) => { ran.push(sql); if (ran.length === 2) throw new Error('boom'); return 0; } };
    await expect(applySeoRankingMigrations(db)).rejects.toThrow('boom');
    expect(ran).toHaveLength(2);
  });
});

describe('the one-time seed of the 72 keywords', () => {
  const seed = seedKeywordsSql();
  const values = [...seed.matchAll(/\('(seokw-[^']+)', '([^']+)', '((?:[^']|'')+)', (\d+)\)/g)];

  it('the 72 of the owner\'s file, in its order, as Google stores queries, under fixed ids', () => {
    expect(KEYWORDS_FROM_FILE).toHaveLength(72);
    expect(values).toHaveLength(72);
    values.forEach((m, i) => {
      expect(m[1]).toBe(seedKeywordId(i + 1));
      expect(m[2]).toBe(SITE);
      expect(m[3]).toBe(normalizeKeyword(KEYWORDS_FROM_FILE[i]));
      expect(Number(m[4])).toBe(i + 1);
    });
    expect(seedKeywordId(1)).toBe('seokw-globaltopgroup.com-001');
    expect(seedKeywordId(72)).toBe('seokw-globaltopgroup.com-072');
    expect(new Set(values.map((m) => m[3])).size).toBe(72); // the unique index would refuse a repeat
    expect(seed).toContain('ที่พัก พัทยา');
  });

  it('only while BOTH tables are empty, and twice at once inserts once', () => {
    expect(seed).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM "seo_keywords"\) AND NOT EXISTS \(SELECT 1 FROM "seo_ranking_weeks"\)/);
    expect(seed).toMatch(/ON CONFLICT DO NOTHING$/);
  });

  it('a quote in a keyword cannot break out of the statement', () => {
    expect(seedKeywordsSql(["it's a test"])).toContain("'it''s a test'");
  });
});

describe('schema.prisma mirrors the tables', () => {
  const schema = readFileSync(join(API, 'prisma', 'schema.prisma'), 'utf8');
  const model = (name: string) => schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`))![1];

  it('SeoKeyword → seo_keywords, unique on site + keyword', () => {
    const m = model('SeoKeyword');
    expect(m).toMatch(/@@map\("seo_keywords"\)/);
    expect(m).toMatch(/@@unique\(\[site, keyword\]\)/);
    for (const col of ['sort_order', 'added_by_id', 'created_at']) expect(m).toContain(`@map("${col}")`);
  });

  it('SeoRankingWeek → seo_ranking_weeks, unique on site + week_to, days as DATE', () => {
    const m = model('SeoRankingWeek');
    expect(m).toMatch(/@@map\("seo_ranking_weeks"\)/);
    expect(m).toMatch(/@@unique\(\[site, weekTo\]\)/);
    for (const col of ['week_from', 'week_to', 'prev_from', 'prev_to']) expect(m).toMatch(new RegExp(`@map\\("${col}"\\) @db\\.Date`));
    for (const col of ['keyword_count', 'ran_at', 'run_by_id']) expect(m).toContain(`@map("${col}")`);
    expect(m).toMatch(/rows\s+Json\s+@default\("\[\]"\)/);
  });
});

describe('wiring', () => {
  it('the module is in the app, and the tables are made at start-up', () => {
    const app = readFileSync(join(API, 'src', 'app.module.ts'), 'utf8');
    expect(app).toMatch(/import \{ SeoRankingModule \} from '\.\/seo-ranking\/seo-ranking\.module'/);
    expect(app).toMatch(/^\s+SeoRankingModule,$/m);
    const boot = readFileSync(join(API, 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(boot).toMatch(/await applySeoRankingMigrations\(this\)\.then\([^\n]*\)\.catch\(/);
  });

  it('normally: Google and the database', () => {
    const p = seoRankingProviders(false) as Array<{ provide: symbol; useFactory: (...a: unknown[]) => unknown }>;
    const client = p.find((x) => x.provide === SEO_CLIENT)!.useFactory();
    const store = p.find((x) => x.provide === SEO_STORE)!.useFactory({} as never);
    expect(client).toBeInstanceOf(GoogleSearchConsoleClient);
    expect(store).toBeInstanceOf(PrismaSeoRankingStore);
  });

  it('with SEO_RANKING_SOURCE=sample: made-up figures, kept in memory, never in the real tables', async () => {
    const p = seoRankingProviders(true) as Array<{ provide: symbol; useValue: unknown }>;
    expect(p.find((x) => x.provide === SEO_CLIENT)!.useValue).toBeInstanceOf(SampleSearchConsoleClient);
    const store = p.find((x) => x.provide === SEO_STORE)!.useValue as MemorySeoRankingStore;
    expect(store).toBeInstanceOf(MemorySeoRankingStore);
    expect((await store.keywords(SITE)).map((k) => k.keyword)).toEqual(KEYWORDS_FROM_FILE.map(normalizeKeyword));
  });
});

// ── the database store against a fake Prisma ──────────────────────────────────────────────────────

type Rec = Record<string, any>;
function fakePrisma() {
  const kws: Rec[] = [];
  const wks: Rec[] = [];
  let seq = 0;
  const calls: Array<[string, Rec]> = [];
  const sameDay = (a: Date, b: Date) => a.getTime() === b.getTime();
  return {
    kws, wks, calls,
    seoKeyword: {
      findMany: async (q: Rec) => { calls.push(['kw.findMany', q]); return kws.filter((k) => k.site === q.where.site).sort((a, b) => a.sortOrder - b.sortOrder).map((k) => ({ ...k })); },
      aggregate: async (q: Rec) => { const own = kws.filter((k) => k.site === q.where.site); return { _max: { sortOrder: own.length ? Math.max(...own.map((k) => k.sortOrder)) : null } }; },
      create: async (q: Rec) => {
        calls.push(['kw.create', q]);
        if (kws.some((k) => k.site === q.data.site && k.keyword === q.data.keyword)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        const row = { id: `c${++seq}`, addedById: null, createdAt: new Date(0), ...q.data };
        kws.push(row);
        return { ...row };
      },
      deleteMany: async (q: Rec) => {
        calls.push(['kw.deleteMany', q]);
        const before = kws.length;
        for (let i = kws.length - 1; i >= 0; i--) if (kws[i].site === q.where.site && kws[i].id === q.where.id) kws.splice(i, 1);
        return { count: before - kws.length };
      },
    },
    seoRankingWeek: {
      findMany: async (q: Rec) => {
        calls.push(['wk.findMany', q]);
        return wks.filter((w) => w.site === q.where.site).sort((a, b) => b.weekTo.getTime() - a.weekTo.getTime())
          .map((w) => Object.fromEntries(Object.keys(q.select).map((k) => [k, w[k]])));
      },
      findUnique: async (q: Rec) => {
        calls.push(['wk.findUnique', q]);
        const { site, weekTo } = q.where.site_weekTo;
        const w = wks.find((x) => x.site === site && sameDay(x.weekTo, weekTo));
        return w ? { ...w } : null;
      },
      upsert: async (q: Rec) => {
        calls.push(['wk.upsert', q]);
        const { site, weekTo } = q.where.site_weekTo;
        const at = wks.findIndex((x) => x.site === site && sameDay(x.weekTo, weekTo));
        if (at >= 0) wks[at] = { ...wks[at], ...q.update };
        else wks.push({ id: `w${++seq}`, ...q.create });
      },
    },
  };
}

const ROWS: KeywordResult[] = [{
  number: 1, keyword: 'pattaya condo', move: 'up', page: 'On 1st Page',
  rows: [{ url: 'https://globaltopgroup.com/properties/the-cloud/', initial: 12.4, current: 8.1, diff: -4.3, move: 'up', page: 'On 1st Page', impressions: 40, clicks: 2, ctr: 5 }],
} as unknown as KeywordResult];

const week = (over: Partial<SeoWeekRow> = {}): SeoWeekRow => ({
  site: SITE, weekFrom: '2026-12-21', weekTo: '2026-12-27', prevFrom: '2026-12-14', prevTo: '2026-12-20',
  status: 'ready', error: null, keywordCount: 1, ranAt: new Date('2026-12-31T03:00:00Z'), runById: null, rows: ROWS, ...over,
});

describe('the database store', () => {
  it('days go in as midnight UTC of the day (how Prisma passes a DATE) and come back the same day', () => {
    expect(toDbDay('2026-12-27').toISOString()).toBe('2026-12-27T00:00:00.000Z');
    expect(fromDbDay(toDbDay('2026-12-27'))).toBe('2026-12-27');
    expect(fromDbDay(toDbDay('2027-01-03'))).toBe('2027-01-03');
  });

  it('saves a week, reads it back whole, and a second run of the same week replaces it', async () => {
    const db = fakePrisma();
    const store = new PrismaSeoRankingStore(db as never);
    await store.saveWeek(week({ status: 'failed', error: 'no_access: not added yet', rows: [], keywordCount: 72 }));
    await store.saveWeek(week());
    expect(db.wks).toHaveLength(1);
    const back = await store.week(SITE, '2026-12-27');
    expect(back).toEqual(week());
    const up = db.calls.filter(([k]) => k === 'wk.upsert').map(([, q]) => q);
    expect(up[1].where).toEqual({ site_weekTo: { site: SITE, weekTo: toDbDay('2026-12-27') } });
    expect(up[1].update.weekTo).toBeUndefined(); // the key itself is never rewritten
    expect(up[1].create.weekFrom).toEqual(toDbDay('2026-12-21'));
  });

  it('lists weeks newest first, without their rows', async () => {
    const db = fakePrisma();
    const store = new PrismaSeoRankingStore(db as never);
    await store.saveWeek(week({ weekFrom: '2026-12-07', weekTo: '2026-12-13', prevFrom: '2026-11-30', prevTo: '2026-12-06' }));
    await store.saveWeek(week());
    const list = await store.weeks(SITE);
    expect(list.map((w) => w.weekTo)).toEqual(['2026-12-27', '2026-12-13']);
    expect(list[0]).not.toHaveProperty('rows');
    const sel = db.calls.find(([k]) => k === 'wk.findMany')![1].select;
    expect(sel.rows).toBeUndefined();
  });

  it('a week that is not there, or not a day at all, is null; a bad day never reaches the database', async () => {
    const db = fakePrisma();
    const store = new PrismaSeoRankingStore(db as never);
    expect(await store.week(SITE, '2026-12-20')).toBeNull();
    const before = db.calls.length;
    expect(await store.week(SITE, 'next-week')).toBeNull();
    expect(db.calls.length).toBe(before);
  });

  it('odd stored values read safely: a status other than ready is failed, rows that are not a list are none', async () => {
    const db = fakePrisma();
    const store = new PrismaSeoRankingStore(db as never);
    db.wks.push({ id: 'x', site: SITE, weekFrom: toDbDay('2026-12-21'), weekTo: toDbDay('2026-12-27'), prevFrom: toDbDay('2026-12-14'), prevTo: toDbDay('2026-12-20'), status: 'odd', error: null, rows: {}, keywordCount: 0, ranAt: new Date(0), runById: null });
    const w = await store.week(SITE, '2026-12-27');
    expect(w!.status).toBe('failed');
    expect(w!.rows).toEqual([]);
  });

  it('keywords: added at the end of the list, a repeat is refused in words, removing says whether it was there', async () => {
    const db = fakePrisma();
    const store = new PrismaSeoRankingStore(db as never);
    const a = await store.addKeyword(SITE, 'pattaya condo', null);
    const b = await store.addKeyword(SITE, 'condo jomtien', 'u1');
    expect([a.sortOrder, b.sortOrder]).toEqual([1, 2]);
    expect(b.addedById).toBe('u1');
    await expect(store.addKeyword(SITE, 'pattaya condo', 'u1')).rejects.toThrow(new ConflictException('That keyword is already in the list'));
    expect((await store.keywords(SITE)).map((k) => k.keyword)).toEqual(['pattaya condo', 'condo jomtien']);
    expect(await store.removeKeyword(SITE, a.id)).toBe(true);
    expect(await store.removeKeyword(SITE, a.id)).toBe(false);
    expect(db.calls.find(([k]) => k === 'kw.deleteMany')![1].where).toEqual({ site: SITE, id: a.id }); // only this site's keyword
  });

  it('another database error is not hidden as "already in the list"', async () => {
    const db = fakePrisma();
    db.seoKeyword.create = async () => { throw new Error('connection lost'); };
    const store = new PrismaSeoRankingStore(db as never);
    await expect(store.addKeyword(SITE, 'x', null)).rejects.toThrow('connection lost');
  });
});

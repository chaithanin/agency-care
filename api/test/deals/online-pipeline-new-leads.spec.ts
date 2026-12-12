import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DealsService } from '../../src/deals/deals.service';
import { boardFloor, pipelineWhere } from '../../src/deals/pipeline.rules';
import {
  NEW_LEADS_CAP, NO_DEAL_SQL, newLeadCard, newLeadsHiddenBy, newLeadsSql, type NewLeadRow, type NewLeadsQuery,
} from '../../src/deals/new-leads.rules';
import { ARRIVED_SQL, ONLINE_SQL } from '../../src/online-sale/online-queue.rules';
import { newLeadsHeader, newLeadsHiddenText, newLeadsSubtitle, newLeadsText, type NewLeadsColumnData } from '../../../web/src/components/deal/newLeads';
import { matches, table, type Row } from '../management/where';

/**
 * The Online Pipeline shows every online lead (2026-12-12; a manager: "all incoming leads from online
 * always show on the Online Pipeline"). No intake makes a deal, so the board gets a first column of
 * the online leads that have none yet, each with Create Deal; and a deal made after the start date
 * for a customer who first wrote before it stays on the board it was made on.
 */

const at = (s: string) => new Date(s);
const FLOOR = at('2026-07-19T17:00:00.000Z'); // 20 July 2026, 00:00 in Bangkok

// ── which customers ───────────────────────────────────────────────────────────

const query = (over: Partial<NewLeadsQuery> = {}): NewLeadsQuery => ({
  pileIds: ['e-pile'], inSight: null, words: [], showRespondIo: true, cap: NEW_LEADS_CAP, ...over,
});

describe('the column\'s customers (newLeadsSql)', () => {
  it('online, not imported history, a lead and not a message contact, with no deal that is not deleted', () => {
    const { sql, params } = newLeadsSql(query());
    expect(sql).toContain(ONLINE_SQL);
    expect(sql).toContain(NO_DEAL_SQL);
    expect(NO_DEAL_SQL).toContain('b."deleted_at" IS NULL');
    // the Online Leads list's own lead / message rule, with the import's pile as a parameter
    expect(sql).toContain(`WHEN l."data_source" = 'meta_lead_ads' THEN true`);
    expect(params).toContainEqual(['e-pile']);
  });

  it('arrived on or after the board\'s start date, newest first, at most the cap, and counted in full', () => {
    const { sql, params } = newLeadsSql(query({ floor: FLOOR }));
    expect(sql).toContain(`${ARRIVED_SQL} >= ($1::timestamptz AT TIME ZONE 'UTC')`);
    expect(params[0]).toBe(FLOOR);
    expect(sql).toContain('(SELECT count(*) FROM q)::int AS total');
    expect(sql).toContain(`ORDER BY q.arrived DESC, q.id LIMIT ${NEW_LEADS_CAP}`);
    expect(NEW_LEADS_CAP).toBe(300);
    // no start date: no floor
    expect(newLeadsSql(query()).sql).not.toContain(`${ARRIVED_SQL} >=`);
  });

  it('the viewer\'s sight: a manager every customer, anyone else only theirs, and nobody\'s is nothing', () => {
    expect(newLeadsSql(query()).sql).not.toContain('l."id" = ANY');
    const mine = newLeadsSql(query({ inSight: ['l1', 'l2'] }));
    expect(mine.sql).toContain('l."id" = ANY ($1::text[])');
    expect(mine.params[0]).toEqual(['l1', 'l2']);
    const none = newLeadsSql(query({ inSight: [] }));
    expect(none.sql).toContain('l."id" = ANY ($1::text[])');
    expect(none.params[0]).toEqual([]);
  });

  it('the board\'s filters a customer can answer: salesperson, dates of arrival, project, search', () => {
    const { sql, params } = newLeadsSql(query({
      owner: ['e-ann', 'u-ann'], arrived: { gte: at('2026-12-07T17:00:00Z'), lt: at('2026-12-08T17:00:00Z') },
      project: 'Lumina', words: ['harry'],
    }));
    expect(sql).toMatch(/\(l\."owner_ids" && \$\d+::text\[\] OR l\."closer_ids" && \$\d+::text\[\]\)/);
    expect(params).toContainEqual(['e-ann', 'u-ann']);
    expect(sql).toMatch(new RegExp(`${ARRIVED_SQL.replace(/[()".]/g, '\\$&')} < \\(\\$\\d+::timestamptz`));
    expect(sql).toMatch(/= ANY \(l\."interested_projects"\) OR l\."interested_in" ILIKE \$\d+ OR l\."qual_project" ILIKE \$\d+/);
    expect(params).toEqual(expect.arrayContaining(['Lumina', '%Lumina%', '%harry%']));
    // nothing typed becomes SQL
    expect(sql).not.toContain('harry');
    expect(sql).not.toContain('Lumina');
  });
});

describe('a filter only a deal can answer hides the column (newLeadsHiddenBy)', () => {
  it('none set, or only the ones a customer answers: shown', () => {
    expect(newLeadsHiddenBy({})).toEqual([]);
    expect(newLeadsHiddenBy({ owner: 'u1', q: 'harry', project: 'Lumina', dateFrom: '2026-12-01', dateTo: '2026-12-08' })).toEqual([]);
    expect(newLeadsHiddenBy({ dateField: 'created', dateFrom: '2026-12-01' })).toEqual([]);
    // a date kind with no dates filters nothing
    expect(newLeadsHiddenBy({ dateField: 'stage' })).toEqual([]);
  });

  it('stage, probability, missing info, agency, tags, next action, a deal\'s date: hidden, and named', () => {
    expect(newLeadsHiddenBy({ stages: 'open,negotiation' })).toEqual(['Deal Stage']);
    expect(newLeadsHiddenBy({ probability: 'high', missing: 'any', agencyId: 'a1' })).toEqual(['Probability', 'Missing info', 'Agency']);
    expect(newLeadsHiddenBy({ labels: 'VIP' })).toEqual(['Tags']);
    expect(newLeadsHiddenBy({ label: '__none__' })).toEqual(['Tags']);
    expect(newLeadsHiddenBy({ nextAction: 'overdue' })).toEqual(['Next Action']);
    expect(newLeadsHiddenBy({ dateField: 'stage', dateFrom: '2026-12-01' })).toEqual(['Show deals by: Stage changed']);
    expect(newLeadsHiddenBy({ dateField: 'added', dateTo: '2026-12-01' })).toEqual(['Show deals by: Added to the board']);
    expect(newLeadsHiddenBy({ stages: ' , ' })).toEqual([]);
  });
});

describe('a card', () => {
  const row: NewLeadRow = {
    id: 'l1', name: 'Harry', phone: '081 234 5678', mobile: null, email: ' ', nationality: 'British',
    dataSource: 'zoho_import', onlineChannel: 'facebook', ownerIds: ['e-ann', 'e-gone'], ownerName: 'Old name',
    createdAt: at('2026-12-10T05:00:00Z'), originalCreatedAt: at('2026-12-09T02:00:00Z'),
    interestedProjects: ['Lumina', 'Lumina'], interestedIn: 'Sea view', qualProject: null,
  };
  const people = new Map([['e-ann', { name: 'Ann', isActive: true }], ['e-gone', { name: 'Gus', isActive: false }]]);

  it('when the customer reached out, where from, the seller, how to reach them', () => {
    const c = newLeadCard(row, people, true);
    expect(c).toMatchObject({
      id: 'l1', name: 'Harry', arrivedAt: at('2026-12-09T02:00:00Z'), phone: '081 234 5678', mobile: null, email: null,
      nationality: 'British', projects: ['Lumina'], sellerName: null,
      sellers: [{ id: 'e-ann', name: 'Ann', left: false }, { id: 'e-gone', name: 'Gus', left: true }],
    });
    expect(c.leadSource).toMatchObject({ mode: 'auto', origin: 'zoho', originLabel: 'Zoho', channel: 'facebook' });
  });

  it('no source time: when the record was made; no seller: the name on the record, else none', () => {
    const c = newLeadCard({ ...row, originalCreatedAt: null, ownerIds: [], interestedProjects: [] }, people, true);
    expect(c.arrivedAt).toEqual(at('2026-12-10T05:00:00Z'));
    expect(c.sellers).toEqual([]);
    expect(c.sellerName).toBe('Old name');
    expect(c.projects).toEqual(['Sea view']);
    expect(newLeadCard({ ...row, ownerIds: [], ownerName: null }, people, true).sellerName).toBeNull();
  });

  it('a respond.io customer says so while respond.io is shown', () => {
    expect(newLeadCard({ ...row, dataSource: 'respondio' }, people, true).leadSource?.originLabel).toBe('respond.io');
  });
});

// ── the board ─────────────────────────────────────────────────────────────────

const NEW_LEADS_MARK = 'NOT EXISTS (SELECT 1 FROM "bookings" b';
const LEADS: Row[] = [
  { id: 'l-ann', name: 'Anna', leadType: 'online', ownerIds: ['e-ann'], closerIds: [], teamId: null, ownerName: null, phone: '0811111111', mobile: null, email: null, nationality: null, dataSource: 'meta_lead_ads', onlineChannel: 'facebook', createdAt: at('2026-12-10T03:00:00Z'), originalCreatedAt: null, interestedProjects: [], interestedIn: null, qualProject: null },
  { id: 'l-ben', name: 'Bao', leadType: 'online', ownerIds: ['e-ben'], closerIds: [], teamId: null, ownerName: null, phone: null, mobile: null, email: 'bao@example.com', nationality: null, dataSource: 'respondio', onlineChannel: 'whatsapp', createdAt: at('2026-12-11T03:00:00Z'), originalCreatedAt: null, interestedProjects: [], interestedIn: null, qualProject: null },
  { id: 'l-none', name: 'Nobody yet', leadType: 'online', ownerIds: [], closerIds: [], teamId: null, ownerName: null, phone: '0822222222', mobile: null, email: null, nationality: null, dataSource: 'zoho_import', onlineChannel: null, createdAt: at('2026-12-12T03:00:00Z'), originalCreatedAt: null, interestedProjects: [], interestedIn: null, qualProject: null },
];
const DEAL = {
  id: 'd1', status: 'open', subStatus: null, unitCount: 2, dealType: 'sale', sellingPrice: 100, discount: 0, labels: [], interestedProjects: [],
  leadId: null, saleId: 'u-ann', closerId: null, createdById: 'u-ann', agencyId: null, projectName: 'P', bookingNo: 'B1', customerName: 'C', dealName: 'D',
  updatedAt: at('2026-12-11T00:00:00Z'), createdAt: at('2026-12-11T00:00:00Z'), nextFollowUpAt: null, probability: null, rentMonthly: null, rentMonths: null,
  stageChangedAt: at('2026-12-11T00:00:00Z'), bookingDate: null, expireDate: null, customerPhone: null, isRepeat: false, customerSource: 'online',
  source: 'manual', quotaCategory: null, deletedAt: null, dataScope: null, activatedAt: null,
};

function board(opts: { raw?: (sql: string, params: unknown[]) => unknown; startDate?: string } = {}) {
  const raw: { sql: string; params: unknown[] }[] = [];
  const employees = [
    { id: 'e-ann', userId: 'u-ann', name: 'Ann', isActive: true, teamId: null, position: 'sales', code: 'ANN' },
    { id: 'e-ben', userId: 'u-ben', name: 'Ben', isActive: true, teamId: null, position: 'sales', code: 'BEN' },
    { id: 'e-pile', userId: null, name: 'Pile', isActive: true, teamId: null, position: 'sales', code: 'PILE' },
  ];
  const emp = table(employees);
  const prisma: Row = {
    dealStage: {
      findMany: async ({ where }: Row = {}) => {
        if (where?.isWon) return [{ key: 'won' }];
        if (where?.isLost) return [];
        return [{ key: 'open', label: 'Open', color: '#888', sortOrder: 1, isActive: true, isWon: false, isLost: false }];
      },
    },
    dealsSetting: { findUnique: async () => (opts.startDate ? { startDate: opts.startDate, updatedAt: null } : null) },
    booking: table([DEAL]),
    customerLead: table(LEADS),
    employee: { ...emp, findUnique: async ({ where }: Row) => employees.find((e) => e.id === where.id) ?? null },
    team: table([]),
    user: table([{ id: 'u-ann', name: 'Ann' }, { id: 'u-ben', name: 'Ben' }]),
    agency: table([]),
    task: table([]),
    $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
      raw.push({ sql, params });
      return sql.includes(NEW_LEADS_MARK) && opts.raw ? opts.raw(sql, params) : [];
    },
  };
  const service = new DealsService(prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never, {} as never);
  const newLeadReads = () => raw.filter((r) => r.sql.includes(NEW_LEADS_MARK));
  return { service, prisma, raw, newLeadReads };
}
const MANAGER = { id: 'u-mg', role: 'manager', activeRole: 'manager' } as never;
const BEN = { id: 'u-ben', role: 'sales', activeRole: 'sales', employeeId: 'e-ben' } as never;
const found = (ids: string[], total = ids.length) => () => [{ total, ids }];

describe('the Online Pipeline\'s first column', () => {
  it('the customers the read names, newest first as it ordered them, with the full count', async () => {
    const { service, newLeadReads } = board({ raw: found(['l-none', 'l-ann'], 312) });
    const out = await service.board(MANAGER, { pipeline: 'online' });
    expect(newLeadReads()).toHaveLength(1);
    expect(out.newLeads).toMatchObject({ shown: true, hiddenBy: [], count: 312, cap: NEW_LEADS_CAP, truncated: true });
    expect(out.newLeads!.items.map((i) => i.id)).toEqual(['l-none', 'l-ann']);
    expect(out.newLeads!.items[1]).toMatchObject({ name: 'Anna', sellers: [{ id: 'e-ann', name: 'Ann', left: false }] });
    expect(out.newLeads!.items[0].leadSource).toMatchObject({ originLabel: 'Zoho' });
  });

  it('the deal totals are the deals\', not the customers\'', async () => {
    const { service } = board({ raw: found(['l-none', 'l-ann']) });
    const out = await service.board(MANAGER, { pipeline: 'online' });
    expect(out.totals).toMatchObject({ count: 1, units: 2 });
    expect(out.columns[0].count).toBe(1);
  });

  it('a manager is asked about every customer; a seller only about theirs', async () => {
    const mg = board({ raw: found([]) });
    await mg.service.board(MANAGER, { pipeline: 'online' });
    expect(mg.newLeadReads()[0].sql).not.toContain('l."id" = ANY');

    const ben = board({ raw: found(['l-ben']) });
    const out = await ben.service.board(BEN, { pipeline: 'online' });
    expect(ben.newLeadReads()[0].params).toContainEqual(['l-ben']);
    expect(out.newLeads!.items.map((i) => i.id)).toEqual(['l-ben']);
  });

  it('the salesperson filter asks by the person\'s employee and user ids, as the deals are', async () => {
    const { service, newLeadReads } = board({ raw: found([]) });
    await service.board(MANAGER, { pipeline: 'online', owner: 'u-ann' });
    expect(newLeadReads()[0].params).toContainEqual(['e-ann', 'u-ann']);
  });

  it('the start date is the board\'s', async () => {
    const { service, newLeadReads } = board({ raw: found([]), startDate: '2026-07-20' });
    await service.board(MANAGER, { pipeline: 'online' });
    expect(newLeadReads()[0].params).toContainEqual(FLOOR);
  });

  it('a filter only a deal can answer hides it, and nothing is read for it', async () => {
    const { service, newLeadReads } = board({ raw: found(['l-ann']) });
    const out = await service.board(MANAGER, { pipeline: 'online', stages: 'open' });
    expect(out.newLeads).toMatchObject({ shown: false, hiddenBy: ['Deal Stage'], count: null, items: [] });
    expect(newLeadReads()).toHaveLength(0);
  });

  it('a read that fails is said on the column, and the deals board still stands', async () => {
    const { service } = board({ raw: () => { throw new Error('canceling statement due to statement timeout'); } });
    const out = await service.board(MANAGER, { pipeline: 'online' });
    expect(out.newLeads).toMatchObject({ shown: true, unavailable: true, count: null, items: [] });
    expect(out.totals.count).toBe(1);
  });

  it('only on the Online Pipeline: the Sales board and the unfiltered board have no such column', async () => {
    for (const pipeline of ['sales', undefined]) {
      const { service, newLeadReads } = board({ raw: found(['l-ann']) });
      const out = await service.board(MANAGER, { pipeline });
      expect('newLeads' in out).toBe(false);
      expect(newLeadReads()).toHaveLength(0);
    }
  });

  it('board only: the read every other page shares (boardRows - the Calendar view) never asks for them', async () => {
    const { service, newLeadReads } = board({ raw: found(['l-ann']) });
    const rows = await service.boardRows(MANAGER, { pipeline: 'online' }, { elsewhere: false });
    expect(rows.read.rows.map((d: Row) => d.id)).toEqual(['d1']);
    expect('newLeads' in rows).toBe(false);
    expect(newLeadReads()).toHaveLength(0);
  });
});

// ── the start date of an online deal ──────────────────────────────────────────

describe('a deal made after the start date stays on the Online Pipeline, whenever its customer first wrote', () => {
  const OLD = at('2026-05-01T03:00:00Z'); // before the floor: a respond.io customer's first message
  const NEW = at('2026-12-10T03:00:00Z');
  const leads: Row[] = [
    { id: 'l-old', leadType: 'online', createdAt: OLD, ownerIds: [], closerIds: [], teamId: null },
    { id: 'l-new', leadType: 'online', createdAt: NEW, ownerIds: [], closerIds: [], teamId: null },
    { id: 'l-walk', leadType: 'walk_in', createdAt: OLD, ownerIds: [], closerIds: [], teamId: null },
  ];
  const deal = (id: string, leadId: string | null, createdAt: Date) => ({
    ...DEAL, id, leadId, createdAt, customerSource: null, updatedAt: createdAt,
  });
  const deals = [
    deal('d-respondio', 'l-old', NEW), // made today for somebody who first wrote in May
    deal('d-old', 'l-old', at('2026-06-01T03:00:00Z')), // made before the floor too: imported-era history
    deal('d-new', 'l-new', NEW),
    deal('d-walk-late', 'l-walk', NEW), // the Sales board's own rule is unchanged
  ];

  function world() {
    const prisma: Row = {
      dealStage: { findMany: async () => [] },
      dealsSetting: { findUnique: async () => ({ startDate: '2026-07-20', updatedAt: null }) },
      booking: table(deals),
      customerLead: table(leads),
      employee: { ...table([]), findUnique: async () => null },
      team: table([]),
    };
    return new DealsService(prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never, {} as never);
  }
  const shown = async (pipeline?: string) =>
    (await world().boardRows(MANAGER, { pipeline }, { elsewhere: false })).read.rows.map((d: Row) => d.id).sort();

  it('the Online Pipeline: the customer came in after the start date, or the deal was made after it', async () => {
    expect(await shown('online')).toEqual(['d-new', 'd-respondio']);
  });

  it('the Sales board and the unfiltered board keep the customer\'s date', async () => {
    expect(await shown('sales')).toEqual([]);
    expect(await shown(undefined)).toEqual(['d-new']);
  });

  it('a search on one board counts the other board by that board\'s own start date', async () => {
    // every deal here is called "C": from the Sales board, the Online Pipeline has two of them
    const fromSales = await world().boardRows(MANAGER, { pipeline: 'sales', q: 'c' });
    expect(fromSales.elsewhere).toEqual({ pipeline: 'online', count: 2 });
    const fromOnline = await world().boardRows(MANAGER, { pipeline: 'online', q: 'c' });
    expect(fromOnline.elsewhere).toEqual({ pipeline: 'sales', count: 0 });
    expect(fromOnline.read.rows.map((d: Row) => d.id).sort()).toEqual(['d-new', 'd-respondio']);
  });

  it('boardFloor adds the deal\'s own date on the Online Pipeline only, and nothing without a start date', () => {
    const base = { OR: [{ leadId: { in: ['l-new'] } }, { AND: [{ leadId: null }, { createdAt: { gte: FLOOR } }] }, { activatedAt: { not: null } }] };
    expect(boardFloor(base, 'online', { gte: FLOOR })).toEqual({ OR: [...base.OR, { createdAt: { gte: FLOOR } }] });
    expect(boardFloor(base, 'sales', { gte: FLOOR })).toBe(base);
    expect(boardFloor(base, 'all', { gte: FLOOR })).toBe(base);
    expect(boardFloor(undefined, 'online', { gte: FLOOR })).toBeUndefined();
    // the Online Pipeline's own rule decides which board a deal is on; the floor only widens the date
    const onlineDeal = { agencyId: null, customerSource: null, leadId: 'l-old', createdAt: NEW };
    expect(matches(onlineDeal, { AND: [pipelineWhere('online', ['l-old'])!, boardFloor(base, 'online', { gte: FLOOR })!] })).toBe(true);
  });

  it('the Online Pipeline\'s report counts by the same start date as its board', () => {
    const SERVICE = readFileSync(join(__dirname, '..', '..', 'src', 'deals', 'deals.service.ts'), 'utf8');
    const report = SERVICE.slice(SERVICE.indexOf('  async report('), SERVICE.indexOf('const reportRead = applyCap('));
    expect(report).toMatch(/boardFloor\(baseFloor, reportPipeline,/);
  });
});

// ── the page ──────────────────────────────────────────────────────────────────

describe('what the page says', () => {
  const col = (over: Partial<NewLeadsColumnData> = {}): NewLeadsColumnData =>
    ({ shown: true, hiddenBy: [], count: 12, cap: 300, truncated: false, items: [], ...over });

  it('the header: the new leads after the deal totals, only when they were read', () => {
    expect(newLeadsHeader(col())).toBe(' · 12 new leads');
    expect(newLeadsHeader(col({ count: 1 }))).toBe(' · 1 new lead');
    expect(newLeadsHeader(col({ count: 0 }))).toBe(' · 0 new leads');
    expect(newLeadsHeader(col({ shown: false, count: null }))).toBe('');
    expect(newLeadsHeader(col({ unavailable: true, count: null }))).toBe('');
    expect(newLeadsHeader(undefined)).toBe('');
    expect(newLeadsText(2)).toBe('2 new leads');
  });

  it('the column: how many, how many shown, or that it could not be read', () => {
    expect(newLeadsSubtitle(col())).toBe('12 leads');
    expect(newLeadsSubtitle(col({ count: 1 }))).toBe('1 lead');
    expect(newLeadsSubtitle(col({ count: 312, truncated: true, items: new Array(300).fill(null) }))).toBe('312 leads · newest 300 shown');
    expect(newLeadsSubtitle(col({ unavailable: true, count: null }))).toBe('Could not be read');
    expect(newLeadsHiddenText(['Deal Stage', 'Agency'])).toMatch(/hidden while filtering by Deal Stage, Agency/);
  });

  const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8').replace(/\r\n/g, '\n');
  const PAGE = read('web', 'src', 'pages', 'DealsPage.tsx');
  const COLUMN = read('web', 'src', 'components', 'deal', 'NewLeadsColumn.tsx');

  it('the column comes before the first stage, and is not a place to drop a deal', () => {
    const column = PAGE.indexOf('<NewLeadsColumn column={newLeads}');
    expect(column).toBeGreaterThan(-1);
    expect(column).toBeLessThan(PAGE.indexOf('{board.columns.map((col) => ('));
    expect(COLUMN).not.toContain('Droppable');
    expect(COLUMN).not.toContain('Draggable');
  });

  it('Create Deal makes the deal from the customer, then the board reloads and opens it here', () => {
    expect(COLUMN).toContain('api.post<{ dealId: string }>(`/deals/from-lead/${lead.id}`, {})');
    expect(COLUMN).toMatch(/d\?\.code === 'LEAD_HAS_OPEN_DEAL' && d\?\.dealId\) onCreated\(d\.dealId\)/);
    expect(PAGE).toMatch(/const onDealFromLead = \(dealId: string\) => \{ load\(\); setOpenDealId\(dealId\); \};/);
    expect(COLUMN).not.toContain('navigate(');
  });

  it('the name opens the customer', () => {
    expect(COLUMN).toContain('to={`/customers/${it.id}`}');
  });

  it('the header adds the count beside the deal totals', () => {
    expect(PAGE).toContain('${money(totals.value)}${newLeadsHeader(board?.newLeads)}');
  });
});

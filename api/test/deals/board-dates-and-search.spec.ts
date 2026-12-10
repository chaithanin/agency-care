import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { DATE_OPTIONS, dateCondition, parseDateOption, type DateIds } from '../../src/deals/board-dates.rules';
import { LOOKUP_CAP, dealSearchSql, dealSearchWords, likeAnywhere, looksUp, phoneNeedle } from '../../src/deals/deal-search.rules';
import { NOT_LEGACY } from '../../src/deals/pipeline.rules';
import { DEAL_DATE_OPTIONS } from '../../../web/src/components/deal/dealCard';
import { matches, type Row } from '../management/where';

/**
 * The Leads board and the Online Pipeline: the date filter and the search (owner, 2026-12-08).
 *   56.jpg - "the data not showing ... when we search something and also dates": the Online
 *            Pipeline for 8 December showed nothing.
 *   65.jpg - "we cannot search anything here": "harry" found nothing on the Leads board.
 */

const IN_RANGE = new Date('2026-12-08T03:00:00Z'); // 10:00 in Bangkok, 8 December
const BEFORE = new Date('2026-12-01T03:00:00Z');
const AFTER = new Date('2026-12-09T03:00:00Z');
const instants = { gte: new Date('2026-12-07T17:00:00Z'), lt: new Date('2026-12-08T17:00:00Z') };
const range = { gte: new Date('2026-12-08T00:00:00Z'), lt: new Date('2026-12-09T00:00:00Z') };
const none: DateIds = { leadsCreated: [], dealsWorked: [], leadsWorked: [] };

/** Which of these deals a date option finds, by running its condition against the rows. */
function found(option: string, deals: Row[], ids: DateIds = none) {
  const c = dateCondition(parseDateOption(option), range, instants, ids);
  const where = { ...(c.set ?? {}), ...(c.and ? { AND: [c.and] } : {}) };
  return deals.filter((d) => matches(d, where)).map((d) => d.id);
}

describe('"Show deals by" - one meaning each (board-dates.rules.ts)', () => {
  it('"Any date" is sent as an empty value, and is read as "any" - not as the deal\'s own created date', () => {
    expect([parseDateOption(''), parseDateOption(undefined), parseDateOption(null), parseDateOption('nonsense')]).toEqual(['any', 'any', 'any', 'any']);
    expect(DATE_OPTIONS.map((o) => parseDateOption(o))).toEqual([...DATE_OPTIONS]);
  });

  // An online customer who came in on the 8th, whose deal row was made on the 9th: the old "Any
  // date" read the deal's own created date, so a manager picking the 8th saw an empty board.
  const online: Row = { id: 'online', leadId: 'L-8th', createdAt: AFTER, stageChangedAt: AFTER, holdNoteAt: null };
  const added: Row = { id: 'added', leadId: 'L-old', createdAt: IN_RANGE, stageChangedAt: IN_RANGE, holdNoteAt: null };
  const worked: Row = { id: 'worked', leadId: 'L-old2', createdAt: BEFORE, stageChangedAt: BEFORE, holdNoteAt: null };
  const quiet: Row = { id: 'quiet', leadId: 'L-old3', createdAt: BEFORE, stageChangedAt: BEFORE, holdNoteAt: null };
  const noLead: Row = { id: 'nolead', leadId: null, createdAt: IN_RANGE, stageChangedAt: BEFORE, holdNoteAt: null };
  const deals = [online, added, worked, quiet, noLead];
  const ids: DateIds = { leadsCreated: ['L-8th'], dealsWorked: [], leadsWorked: ['L-old2'] };

  it('any: the customer came in, the deal was added, moved, or was worked on in the range', () => {
    expect(found('', deals, ids)).toEqual(['online', 'added', 'worked', 'nolead']);
  });

  it('created: the customer came in (a deal with no customer uses its own date) - as before', () => {
    expect(found('created', deals, ids)).toEqual(['online', 'nolead']);
  });

  it('added: the card\'s "Added"', () => {
    expect(found('added', deals, ids)).toEqual(['added', 'nolead']);
  });

  it('activity: worked on - an edit, a report, a note, a visit, a call - or moved', () => {
    expect(found('activity', deals, ids)).toEqual(['added', 'worked']);
    expect(found('activity', deals, { ...ids, dealsWorked: ['quiet'] })).toEqual(['added', 'worked', 'quiet']);
  });

  it('stage, hold end and the old booking date keep their single column', () => {
    expect(dateCondition('stage', range, instants, none)).toEqual({ set: { stageChangedAt: instants } });
    expect(dateCondition('expected', range, instants, none)).toEqual({ set: { expireDate: range } });
    expect(dateCondition('deal', range, instants, none)).toEqual({ set: { bookingDate: range } });
  });

  it('the menu offers every option but the booking date, which a deal made here never has', () => {
    const offered = DEAL_DATE_OPTIONS.map((o) => parseDateOption(o.value));
    expect(offered).toEqual(DATE_OPTIONS.filter((o) => o !== 'deal'));
    for (const o of DEAL_DATE_OPTIONS) expect(o.hint.length).toBeGreaterThan(10);
  });
});

describe('the legacy scope keeps a deal whose scope was never written', () => {
  it('`not: legacy` alone is SQL `<>`, which drops NULL; the board\'s clause names it', () => {
    const rows = [{ id: 'op', dataScope: 'operational' }, { id: 'blank', dataScope: null }, { id: 'old', dataScope: 'legacy' }];
    expect(rows.filter((r) => matches(r, { dataScope: { not: 'legacy' } })).map((r) => r.id)).toEqual(['op']);
    expect(rows.filter((r) => matches(r, NOT_LEGACY)).map((r) => r.id)).toEqual(['op', 'blank']);
  });
});

describe('what a search word is matched against (deal-search.rules.ts)', () => {
  it('words, lower-cased; a phone typed with spaces stays one word', () => {
    expect(dealSearchWords('  Harry  Potter ')).toEqual(['harry', 'potter']);
    expect(dealSearchWords('081 234 5678')).toEqual(['0812345678']);
    expect(dealSearchWords('+66 81 234 5678')).toEqual(['+66812345678']);
    expect(dealSearchWords('')).toEqual([]);
  });

  it('a phone is compared by its digits, the last nine of a long one, without the national 0', () => {
    expect(phoneNeedle('0812345678')).toBe('812345678');
    expect(phoneNeedle('+66812345678')).toBe('812345678');
    expect(phoneNeedle('081-234-5678')).toBe('812345678');
    expect(phoneNeedle('5678')).toBe('5678');
    expect(phoneNeedle('081234')).toBe('81234');
    expect([phoneNeedle('123'), phoneNeedle('harry'), phoneNeedle('A-1201')]).toEqual([null, null, null]);
  });

  it('LIKE\'s own wildcards are taken literally', () => {
    expect(likeAnywhere('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('a word of one or two letters searches only the deal\'s own columns', () => {
    expect(looksUp('ab')).toBe(false);
    expect(dealSearchSql('ab')).toBeNull();
    expect(looksUp('har')).toBe(true);
  });

  it('a name is looked for on the customer as it is NOW, their projects, the agency and the people', () => {
    const q = dealSearchSql('harry')!;
    expect(q.params).toEqual(['%harry%']);
    for (const col of ['l."name"', 'l."first_name"', 'l."last_name"', 'l."agency_name"', 'l."interested_projects"', 'b."interested_projects"', 'b."agent_name"', '"agencies"', '"users"', '"employees"']) {
      expect(q.sql).toContain(col);
    }
    expect(q.sql).toContain('b."deleted_at" IS NULL');
    expect(q.sql).toContain(`LIMIT ${LOOKUP_CAP}`);
    expect(q.sql).not.toContain('harry'); // the word is a parameter, never in the text
  });

  it('a number is looked for by digits on the deal\'s phone and the customer\'s phone AND mobile', () => {
    const q = dealSearchSql('081-234-5678')!;
    expect(q.params).toEqual(['%081-234-5678%', '%812345678%']);
    expect(q.sql).toContain(`regexp_replace(COALESCE(l."mobile", ''), '\\D', '', 'g') LIKE $2`);
    expect(q.sql).toContain(`regexp_replace(COALESCE(b."customer_phone", ''), '\\D', '', 'g') LIKE $2`);
    // four digits: only the digit lookup, the text one would need three letters it does not have
    expect(dealSearchSql('5678')!.params).toEqual(['%5678%', '%5678%']);
  });
});

// ── The service, with the queries read back ────────────────────────────────

function make(opts: { raw?: (sql: string, params: unknown[]) => unknown; leads?: Row[] } = {}) {
  const queries: Row[] = [];
  const reportQueries: Row[] = [];
  const raw: { sql: string; params: unknown[] }[] = [];
  const audits: Row[] = [];
  const created: Row[] = [];
  const prisma: Row = {
    dealStage: {
      findMany: async ({ where }: Row = {}) => {
        if (where?.isWon === true) return [{ key: 'completed' }];
        return [{ key: 'open', label: 'Open', color: '#888', sortOrder: 1, isActive: true, isWon: false, isLost: false }];
      },
      findUnique: async () => ({ key: 'open' }),
    },
    dealsSetting: { findUnique: async () => null },
    booking: {
      // the board orders its read by the last change; the report reads without an order
      findMany: async (a: Row) => { (a.orderBy ? queries : reportQueries).push(a.where); return []; },
      findFirst: async () => null,
      count: async () => 0,
      create: async ({ data }: Row) => { created.push(data); return { id: 'new-deal', ...data }; },
    },
    customerLead: {
      findMany: async ({ where }: Row = {}) => (opts.leads ?? []).filter((l) => matches(l, where)).map((l) => ({ id: l.id })),
      findUnique: async ({ where }: Row) => (opts.leads ?? []).find((l) => l.id === where.id) ?? null,
      update: async () => ({}),
    },
    employee: { findFirst: async () => null, findUnique: async () => null, findMany: async () => [] },
    user: { findMany: async () => [] },
    agency: { findMany: async () => [] },
    task: { findMany: async () => [] },
    $queryRawUnsafe: async (sql: string, ...params: unknown[]) => { raw.push({ sql, params }); return opts.raw ? opts.raw(sql, params) : []; },
  };
  const service = new DealsService(
    prisma as never, { log: async (...a: unknown[]) => { audits.push(a as never); } } as never, { emitChange: () => {} } as never,
    {} as never, {} as never, undefined, { searchLabels: async () => [] } as never,
  );
  const manager = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
  return { service, queries, reportQueries, raw, audits, created, manager };
}

const dateClause = (where: Row) => (where.AND as Row[]).find((c) => JSON.stringify(c).includes('stageChangedAt'));

describe('the board and its report filter the same dates', () => {
  const leads = [{ id: 'L-8th', createdAt: IN_RANGE }, { id: 'L-old', createdAt: BEFORE }];

  it('"Any date" on the board is the broad meaning, with the customers who came in that day', async () => {
    const { service, queries, manager } = make({ leads });
    await service.board(manager, { dateField: '', dateFrom: '2026-12-08', dateTo: '2026-12-08', pipeline: 'online' });
    const where = queries[0];
    expect(where.createdAt).toBeUndefined(); // no longer the deal row's own date alone
    const c = JSON.stringify(dateClause(where));
    expect(c).toContain('"leadId":{"in":["L-8th"]}');
    expect(c).toContain('"stageChangedAt"');
  });

  it('the report gets the same clause for the same choice, and the board it is opened from', async () => {
    const { service, queries, reportQueries, manager } = make({ leads });
    const f = { dateField: '', dateFrom: '2026-12-08', dateTo: '2026-12-08' };
    await service.board(manager, f);
    await service.report(manager, { ...f, pipeline: 'online' });
    expect(JSON.stringify(dateClause(reportQueries[0]))).toBe(JSON.stringify(dateClause(queries[0])));
    expect(JSON.stringify(reportQueries[0])).toContain('"customerSource":"online"');
  });

  it('both keep the deals whose scope was never written', async () => {
    const { service, queries, reportQueries, manager } = make();
    await service.board(manager, {});
    await service.report(manager, {});
    for (const w of [queries[0], reportQueries[0]]) {
      expect(w.dataScope).toBeUndefined();
      expect(w.AND).toContainEqual(NOT_LEGACY);
    }
  });
});

describe('the search finds a deal by its customer, agency and people', () => {
  const termOf = (where: Row, i = 0) => (where.AND as Row[]).filter((c) => c.OR && JSON.stringify(c.OR).includes('customerName'))[i].OR as Row[];

  it('"harry": the deals the lookup names are part of the word\'s match', async () => {
    const { service, queries, raw, manager } = make({ raw: () => [{ id: 'd-harry' }] });
    await service.board(manager, { q: 'harry', pipeline: 'sales' });
    expect(raw).toHaveLength(1);
    expect(raw[0].params).toEqual(['%harry%']);
    expect(termOf(queries[queries.length - 1])).toContainEqual({ id: { in: ['d-harry'] } });
  });

  it('a short word costs no lookup; a failed lookup leaves the deal\'s own columns searched', async () => {
    const short = make();
    await short.service.board(short.manager, { q: 'ab' });
    expect(short.raw).toHaveLength(0);

    const broken = make({ raw: () => { throw new Error('relation does not exist'); } });
    await expect(broken.service.board(broken.manager, { q: 'harry' })).resolves.toBeDefined();
    const or = termOf(broken.queries[0]);
    expect(or).toContainEqual({ customerName: { contains: 'harry', mode: 'insensitive' } });
    expect(or.some((c) => 'id' in c)).toBe(false);
  });

  it('a number typed with spaces is one word, matched by its digits', async () => {
    const { service, queries, raw, manager } = make({ raw: () => [{ id: 'd-phone' }] });
    await service.board(manager, { q: '081 234 5678' });
    expect(raw[0].params).toEqual(['%0812345678%', '%812345678%']);
    expect(termOf(queries[0])).toContainEqual({ id: { in: ['d-phone'] } });
  });
});

describe('a customer made into a deal', () => {
  const lead = { id: 'L1', name: 'Harry Potter', phone: '', mobile: '081-234-5678', ownerIds: [], agencyId: null, primaryType: 'prospect', interestedProjects: [] };

  it('keeps the mobile when there is no phone, and writes ONE "create" row that says where it came from', async () => {
    const { service, audits, created, manager } = make({ leads: [lead] });
    await service.convertLeadToDeal(manager, 'L1', {});
    expect(created[0]).toMatchObject({ customerName: 'Harry Potter', customerPhone: '081-234-5678', leadId: 'L1' });
    const creates = audits.filter((a) => a[1] === 'create' && a[2] === 'deal');
    expect(creates).toHaveLength(1);
    expect(creates[0][4]).toMatchObject({ after: { fromLead: 'L1', leadName: 'Harry Potter', repeat: false }, remark: 'Converted from lead' });
  });
});

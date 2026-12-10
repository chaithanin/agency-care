import { AuditLogsController } from '../../src/audit-logs/audit-logs.controller';
import {
  AUDIT_ORDER, MATCH_NOTHING, METADATA_NAME_PATHS, ONLINE_KEYS, SCOPE_CAP, ScopeIds, capped, caseVariants,
  onlineScopeWhere, parseHistoryPipeline, pipelineOfDeal, searchWhere,
} from '../../src/audit-logs/audit-scope.rules';
import { describeAudit, detailClause, remarkText } from '../../src/audit-logs/describe-audit.rules';
import { pipelineWhere } from '../../src/deals/pipeline.rules';
import { historyParams, linkOf, pageEntityOf } from '../../../web/src/utils/activityHistory';

/**
 * The Activity history drawer on the Online Pipeline (owner, 2026-12-08, on a screenshot of it:
 * "Activity history shows wrong data").
 *
 * What was wrong, each found in the code:
 *   1/2. its "Online pipeline" scope asked for every deal on both boards, and for deals only - not the
 *        customer edits, hand-overs, notes, photos, visits, tasks and appointments the online team
 *        actually spends the day on;
 *   3.   search matched the record type, the id and the person - a customer's name found nothing;
 *   4.   a row with a remark read "details: remark", the key's name, not the words;
 *   6.   "add task" on a deal read "Updated deal <the task's title>";
 *   7.   the person picker listed active accounts only;
 *   8.   paging was ordered by time alone, so rows of the same instant could repeat or be skipped;
 *   9.   "Open the record" took every deal to the Sales team's board.
 */

const IDS: ScopeIds = {
  deals: ['d1', 'd2'], leads: ['l1'], records: ['r1'], visits: ['v1'], tasks: ['t1'], appointments: ['a1'],
};

describe('1. the online scope, as a where', () => {
  it('only `pipeline=online` turns it on', () => {
    expect(parseHistoryPipeline('online')).toBe('online');
    expect(parseHistoryPipeline(' online ')).toBe('online');
    expect(parseHistoryPipeline('sales')).toBeNull();
    expect(parseHistoryPipeline(undefined)).toBeNull();
    expect(parseHistoryPipeline(['online'])).toBeNull();
  });

  it('the deal family is keyed by the online deals, the customer\'s work by its own ids', () => {
    const w = onlineScopeWhere(IDS, ['deal', 'deal_commission', 'customer_lead', 'customer_record', 'office_visit', 'task', 'appointment']);
    expect(w).toEqual({
      OR: [
        { entity: { in: ['deal', 'deal_commission'] }, entityId: { in: ['d1', 'd2'] } },
        { entity: 'customer_lead', entityId: { in: ['l1'] } },
        { entity: 'customer_record', entityId: { in: ['r1'] } },
        { entity: 'office_visit', entityId: { in: ['v1'] } },
        { entity: 'task', entityId: { in: ['t1'] } },
        { entity: 'appointment', entityId: { in: ['a1'] } },
      ],
    });
  });

  it('a record type the scope has no ids for is left out, not let through unfiltered', () => {
    // deal stage settings and seller-name links are not about one online deal or customer
    expect(onlineScopeWhere(IDS, ['deal_stage', 'seller_name_link'])).toEqual(MATCH_NOTHING);
    expect(onlineScopeWhere(IDS, ['deal', 'deal_stage'])).toEqual({ entity: 'deal', entityId: { in: ['d1', 'd2'] } });
  });

  it('NEGATIVE: an empty scope shows nothing, never everything', () => {
    const none: ScopeIds = { deals: [], leads: [], records: [], visits: [], tasks: [], appointments: [] };
    expect(onlineScopeWhere(none, ['deal', 'customer_lead'])).toEqual(MATCH_NOTHING);
    expect(onlineScopeWhere(none)).toEqual(MATCH_NOTHING);
  });

  it('no list of types means every type the scope knows; ids are not repeated', () => {
    const w = onlineScopeWhere({ ...IDS, deals: ['d1', 'd1'] }) as { OR: { entity: unknown; entityId: { in: string[] } }[] };
    expect(w.OR).toHaveLength(6);
    expect(w.OR[0]).toEqual({ entity: { in: ['deal', 'booking', 'deal_commission', 'deal_promotion_value', 'deal_payment_plan'] }, entityId: { in: ['d1'] } });
    expect(Object.keys(ONLINE_KEYS)).toEqual(expect.arrayContaining(['customer_lead', 'customer_record', 'office_visit', 'task', 'appointment']));
  });

  it('each list is cut at its cap, newest first, and says so', () => {
    expect(capped([1, 2, 3], 2)).toEqual({ rows: [1, 2], cut: true });
    expect(capped([1, 2], 2)).toEqual({ rows: [1, 2], cut: false });
    // all the caps together stay far inside Postgres' 32k bind parameters
    expect(Object.values(SCOPE_CAP).reduce((a, b) => a + b, 0)).toBeLessThan(20000);
  });
});

describe('9. which board a deal is on - the board\'s own rule, for one row', () => {
  /** pipelineWhere('online') read as a predicate, so the two are checked against each other. */
  const onBoard = (d: { agencyId: string | null; customerSource: string | null; leadId: string | null }, online: string[]) => {
    const w = pipelineWhere('online', online) as { agencyId: null };
    expect(w.agencyId).toBeNull();
    if (d.agencyId) return false;
    if (d.customerSource === 'online') return true;
    return (d.customerSource === null || d.customerSource === '') && !!d.leadId && online.includes(d.leadId);
  };
  const cases = [
    { agencyId: 'ag1', customerSource: 'online', leadId: 'l1' },
    { agencyId: null, customerSource: 'online', leadId: null },
    { agencyId: null, customerSource: 'walk_in', leadId: 'l1' },
    { agencyId: null, customerSource: '', leadId: 'l1' },
    { agencyId: null, customerSource: null, leadId: 'l1' },
    { agencyId: null, customerSource: null, leadId: 'l2' },
    { agencyId: null, customerSource: null, leadId: null },
  ];

  it.each(cases)('%o', (d) => {
    const leadType = d.leadId === 'l1' ? 'online' : 'walk_in';
    expect(pipelineOfDeal({ ...d, leadType })).toBe(onBoard(d, ['l1']) ? 'online' : 'sales');
  });

  it('"Open the record" goes to that board; without a board, where it always went', () => {
    expect(linkOf('deal', 'd1', 'online')).toBe('/online-sale/pipeline?open=d1');
    expect(linkOf('deal_commission', 'd1', 'online')).toBe('/online-sale/pipeline?open=d1');
    expect(linkOf('deal', 'd1', 'sales')).toBe('/deals?open=d1');
    expect(linkOf('deal', 'd1')).toBe('/deals?open=d1');
    // NEGATIVE: the hint is for deals only
    expect(linkOf('task', 't1', 'online')).toBe('/management/tasks/t1');
  });
});

describe('the drawer asks for the online scope on the Online Pipeline only', () => {
  it('the Online pipeline page sends pipeline=online with the customer\'s work', () => {
    const page = pageEntityOf('/online-sale/pipeline');
    expect(page?.pipeline).toBe('online');
    expect(page?.entities).toEqual(expect.arrayContaining(['deal', 'customer_lead', 'customer_record', 'office_visit', 'task', 'appointment']));
    expect(historyParams({ scope: 'page', page, limit: 30, offset: 0 })).toMatchObject({ pipeline: 'online' });
  });

  it('NEGATIVE: All activity, and the Leads board, send no pipeline', () => {
    const page = pageEntityOf('/online-sale/pipeline');
    expect(historyParams({ scope: 'all', page, limit: 30, offset: 0 })).not.toHaveProperty('pipeline');
    const leads = pageEntityOf('/deals');
    expect(leads?.pipeline).toBeUndefined();
    expect(historyParams({ scope: 'page', page: leads, limit: 30, offset: 0 })).not.toHaveProperty('pipeline');
  });
});

describe('3. search finds the customer, the deal number and the title', () => {
  it('as typed, in lower case, capitalised and in capitals', () => {
    expect(caseVariants(' harry potter ')).toEqual(['harry potter', 'Harry Potter', 'HARRY POTTER']);
    expect(caseVariants('BK-12')).toEqual(['BK-12', 'bk-12', 'Bk-12']);
    expect(caseVariants('   ')).toEqual([]);
  });

  it('the person and the record type as before, the records found by name, and the names in the metadata', () => {
    const or = searchWhere('Kate', { deals: ['d1'], leads: ['l1'], tasks: [], agencies: ['ag1'] });
    expect(or.slice(0, 4)).toEqual([
      { entity: { contains: 'Kate', mode: 'insensitive' } },
      { entityId: { contains: 'Kate', mode: 'insensitive' } },
      { user: { name: { contains: 'Kate', mode: 'insensitive' } } },
      { user: { email: { contains: 'Kate', mode: 'insensitive' } } },
    ]);
    expect(or).toContainEqual({ entity: { in: ['deal', 'booking', 'deal_commission', 'deal_promotion_value', 'deal_payment_plan'] }, entityId: { in: ['d1'] } });
    expect(or).toContainEqual({ entity: 'customer_lead', entityId: { in: ['l1'] } });
    expect(or).toContainEqual({ entity: { in: ['agency', 'agency_onboarding', 'agency_matrix'] }, entityId: { in: ['ag1'] } });
    // an empty list adds nothing - `IN ()` would match nothing anyway, and only cost a clause
    expect(or.some((c) => (c as { entity?: unknown }).entity === 'task')).toBe(false);
    expect(or).toContainEqual({ metadata: { path: ['after', 'customerName'], string_contains: 'kate' } });
    expect(or).toContainEqual({ metadata: { path: ['title'], string_contains: 'Kate' } });
    expect(METADATA_NAME_PATHS).toEqual(expect.arrayContaining([['after', 'bookingNo'], ['after', 'leadName'], ['before', 'title']]));
  });

  it('NEGATIVE: an empty search is no filter', () => {
    expect(searchWhere('  ')).toEqual([]);
  });
});

describe('8. paging keeps one order', () => {
  it('newest first, then by id', () => {
    expect(AUDIT_ORDER).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });
});

describe('4. a remark is shown as words', () => {
  it('the writer\'s words, without the ones the sentence already says', () => {
    expect(remarkText('Converted from lead')).toBe('Converted from lead');
    expect(remarkText('Deleted deal: wrong customer')).toBe('wrong customer');
    expect(remarkText('Created new deal')).toBeNull();
    expect(remarkText('  ')).toBeNull();
    expect(detailClause({ remark: 'Converted from lead' })).toBe('Converted from lead');
  });

  it('NEGATIVE: never "details: remark"', () => {
    expect(detailClause({ remark: 'Customer Repeat - new cycle' })).toBe('Customer Repeat - new cycle');
    expect(detailClause({ remark: 'Created new deal' })).toBeNull();
    expect(describeAudit('create', 'deal', { after: { stage: 'open', customerName: 'Mr. Dylan', bookingNo: 'BK-9' }, remark: 'Created new deal' }))
      .toBe('Created deal BK-9');
    expect(describeAudit('delete', 'deal', { before: { bookingNo: 'BK-9' }, remark: 'Deleted deal: duplicate' }))
      .toBe('Deleted deal BK-9 - duplicate');
  });

  it('a stage move says it once', () => {
    const meta = { changes: ['stage'], before: { stage: 'open' }, after: { stage: 'booking' }, remark: 'Moved stage: open → booking' };
    expect(detailClause(meta)).toBe('stage: open to booking');
  });

  it('the "never empty" rule holds: other keys are still named', () => {
    expect(detailClause({ approvalStatus: 'draft', projectId: 'p1' })).toBe('details: approvalStatus, projectId');
    expect(detailClause({ remark: 'Created new deal', projectId: 'p1' })).toBe('details: projectId');
  });
});

describe('6. adding a task to a deal names the deal', () => {
  const meta = { action: 'add_task', taskId: 't1', title: 'Follow up: Mr. Dylan' };

  it('the deal from what is known about it, the task\'s title as what was added', () => {
    expect(describeAudit('update', 'deal', meta, { subject: 'BK-9 · Mr. Dylan' }))
      .toBe('Added a task to deal BK-9 · Mr. Dylan - Follow up: Mr. Dylan');
    expect(describeAudit('update', 'deal', meta)).toBe('Added a task to a deal - Follow up: Mr. Dylan');
    expect(describeAudit('update', 'deal', { action: 'add_task', created: 3 }, { subject: 'BK-9' }))
      .toBe('Added a task to deal BK-9 - 3 repeating tasks');
  });

  it('NEGATIVE: the task\'s title is not the deal\'s name', () => {
    expect(describeAudit('update', 'deal', meta, { subject: 'BK-9' })).not.toMatch(/^Updated deal Follow up/);
  });

  it('the other steps on a deal say which step', () => {
    expect(describeAudit('update', 'deal', { action: 'send_to_booking', bookingNo: 'BK-9', ok: true }))
      .toBe('Sent deal BK-9 to the booking system');
    expect(describeAudit('update', 'deal', { action: 'send_to_booking', ok: false, status: 400 }, { subject: 'BK-9' }))
      .toBe('Sent deal BK-9 to the booking system - not accepted (400)');
    expect(describeAudit('update', 'deal', { action: 'hold_follow_up', withWhom: 'customer', channel: 'line' }, { subject: 'BK-9' }))
      .toBe('Followed up the hold on deal BK-9 - with customer via line');
  });

  it('any other deal row is named by the deal as it is now', () => {
    expect(describeAudit('update', 'deal', { changes: ['value'], before: { value: 1 }, after: { value: 2 } }, { subject: 'BK-9 · Mr. Dylan' }))
      .toBe('Updated deal BK-9 · Mr. Dylan - value: 1 to 2');
  });
});

describe('the online team\'s work on a customer reads as that work', () => {
  it('a note or a photo, and for whom', () => {
    expect(describeAudit('create', 'customer_record', { after: { kind: 'photo', leadId: 'l1' } }, { subject: 'Mr. Dylan' }))
      .toBe('Added a photo for Mr. Dylan');
    expect(describeAudit('delete', 'customer_record', { before: { kind: 'note', leadId: 'l1' } }, { subject: 'Mr. Dylan', kind: null }))
      .toBe('Deleted a note for Mr. Dylan');
    expect(describeAudit('create', 'customer_record', { after: { kind: 'contact_log' } }, { subject: 'Mr. Dylan' }))
      .toBe('Added a contact log for Mr. Dylan');
    // a row whose kind and customer are both unknown still says what it was
    expect(describeAudit('update', 'customer_record', { after: {} })).toBe('Edited a customer record');
  });

  it('a hand-over names both people, not "details: sales"', () => {
    expect(describeAudit('assign', 'customer_lead', { sales: 'Anna → Ben' }, { subject: 'Mr. Pavel' }))
      .toBe('Changed who looks after Mr. Pavel - Sales: Anna → Ben');
    expect(detailClause({ sales: 'Anna → Ben', closer: '— → Cat' })).toBe('Sales: Anna → Ben - Closer: — → Cat');
  });

  it('a logged contact says how', () => {
    expect(describeAudit('update', 'customer_lead', { action: 'contacted', method: 'phone_call' }, { subject: 'Mr. Pavel' }))
      .toBe('Updated customer lead Mr. Pavel - contacted by phone call');
  });
});

describe('the endpoint', () => {
  type Q = { where: Record<string, unknown>; orderBy?: unknown; include?: unknown };
  const make = (opts: { leads?: number; logs?: unknown[] } = {}) => {
    const asked: Q[] = [];
    const leadRows = Array.from({ length: opts.leads ?? 1 }, (_, i) => ({ id: `l${i + 1}` }));
    const prisma = {
      auditLog: {
        findMany: async (q: Q) => { if (q.include) asked.push(q); return q.include ? (opts.logs ?? []) : []; },
        count: async () => 0,
      },
      task: { findMany: async () => [] },
      customerLead: {
        findMany: async (q: { where: { leadType?: string; id?: unknown } }) => (q.where.leadType === 'online'
          ? leadRows
          : [{ id: 'l1', name: 'Mr. Dylan', leadType: 'online' }]),
      },
      booking: {
        findMany: async (q: { where: { id?: unknown } }) => (q.where.id
          ? [{ id: 'd1', bookingNo: 'BK-9', customerName: 'Dylan', dealName: null, agencyId: null, customerSource: null, leadId: 'l1' }]
          : [{ id: 'd1' }]),
      },
      customerRecord: { findMany: async () => [{ id: 'r1', kind: 'photo', customerLeadId: 'l1' }] },
      officeVisit: { findMany: async () => [] },
      appointment: { findMany: async () => [] },
      agency: { findMany: async () => [] },
    };
    return { ctl: new AuditLogsController(prisma as never), asked };
  };
  // search, action, entity, entityId, userId, from, to - then the viewer, then the pipeline
  const none = [undefined, undefined, undefined, undefined, undefined, undefined, undefined] as const;

  it('pipeline=online adds the scope beside the other filters, ordered newest then id', async () => {
    const t = make();
    await t.ctl.list('30', '0', undefined, undefined, 'deal,customer_record', undefined, undefined, undefined, undefined, 'u1', 'online');
    const q = t.asked[0];
    expect(q.orderBy).toEqual(AUDIT_ORDER);
    expect(q.where.entity).toEqual({ in: ['deal', 'customer_record'] });
    expect(q.where.AND).toEqual([{
      OR: [
        { entity: 'deal', entityId: { in: ['d1'] } },
        { entity: 'customer_record', entityId: { in: ['r1'] } },
      ],
    }]);
  });

  it('NEGATIVE: a private task in the scope stays hidden - the scope only ever narrows', async () => {
    const asked: Q[] = [];
    const prisma = {
      auditLog: { findMany: async (q: Q) => { if (q.include) asked.push(q); return []; }, count: async () => 0 },
      // the private-task rule asks for private tasks; the scope asks for the online customers' tasks
      task: {
        findMany: async (q: { where: { privateOwnerId?: unknown } }) => (q.where.privateOwnerId
          ? [{ id: 't9', privateOwnerId: 'e-x', assignedToId: null, assigneeIds: [], createdById: null }]
          : [{ id: 't9' }]),
      },
      employee: { findFirst: async () => null },
      customerLead: { findMany: async () => [{ id: 'l1' }] },
      booking: { findMany: async () => [] },
      customerRecord: { findMany: async () => [] },
      officeVisit: { findMany: async () => [] },
      appointment: { findMany: async () => [] },
    };
    await new AuditLogsController(prisma as never).list('30', '0', undefined, undefined, 'task', undefined, undefined, undefined, undefined, 'u1', 'online');
    expect(asked[0].where.AND).toEqual([
      { OR: [{ entity: { not: 'task' } }, { entityId: null }, { entityId: { notIn: ['t9'] } }] },
      { entity: 'task', entityId: { in: ['t9'] } },
    ]);
  });

  it('NEGATIVE: without it nothing is narrowed by pipeline', async () => {
    const t = make();
    const r = await t.ctl.list('30', '0', undefined, undefined, 'deal', undefined, undefined, undefined, undefined, 'u1');
    expect(t.asked[0].where).toEqual({ entity: 'deal' });
    expect(r).not.toHaveProperty('scopeCut');
  });

  it('says when the scope was cut', async () => {
    const t = make({ leads: SCOPE_CAP.leads + 1 });
    const r = await t.ctl.list('30', '0', ...none, 'u1', 'online');
    expect(r.scopeCut).toBe(true);
  });

  it('a search looks the customer up, and reads the names in the rows', async () => {
    const t = make();
    await t.ctl.list('30', '0', 'dylan');
    const or = t.asked[0].where.OR as unknown[];
    expect(or).toContainEqual({ entity: 'customer_lead', entityId: { in: ['l1'] } });
    expect(or).toContainEqual({ metadata: { path: ['after', 'customerName'], string_contains: 'Dylan' } });
  });

  it('each deal row carries its board, and its sentence names the deal', async () => {
    const logs = [
      { id: 'x1', action: 'update', entity: 'deal', entityId: 'd1', metadata: { action: 'add_task', title: 'Call back' }, userId: null, user: null, ip: null, createdAt: new Date() },
      { id: 'x2', action: 'create', entity: 'customer_record', entityId: 'r1', metadata: { after: { kind: 'photo', leadId: 'l1' } }, userId: null, user: null, ip: null, createdAt: new Date() },
    ];
    const t = make({ logs });
    const r = await t.ctl.list('30', '0');
    expect(r.logs[0]).toMatchObject({ pipeline: 'online', description: 'Added a task to deal BK-9 · Mr. Dylan - Call back' });
    expect(r.logs[1]).toMatchObject({ description: 'Added a photo for Mr. Dylan' });
    expect(r.logs[1]).not.toHaveProperty('pipeline');
  });
});

import { contactKindOf, isLead, leadSql, reachable, takenBySeller } from '../../src/online-sale/lead-or-message.rules';
import { Params, defaultSort, likePattern, phoneDigits, queueFilters, queueSql, readCounts, sharedConditions, wordSql } from '../../src/online-sale/online-queue.rules';
import { OnlineQueueService } from '../../src/online-sale/online-queue.service';
import { olderRecordsAdded } from '../../src/online-sale/contact-kind';
import { excerpt, howLabel, shapeLastContacts } from '../../src/online-sale/last-contact';
import { waitingWords } from '../../src/online-sale/online-sale.rules';

/**
 * Online Leads (2026-12-08): "fix this data to be corrected ... messages record as a messages record
 * but leads as leads record ... search by any key words ... from this date to this date, and also show
 * seller". The statement itself was also run against a real Postgres while it was written; here its
 * parts are pinned.
 */
const ctx = { employeeId: 'me', now: new Date('2026-12-08T05:00:00Z'), endOfToday: new Date('2026-12-08T17:00:00Z'), pileIds: ['pile'], showRespondIo: true };

describe('a lead or a message', () => {
  it.each([
    ['a phone', { phone: '081-234-5678' }], ['a mobile', { mobile: '+66 81 234 5678' }], ['an e-mail', { email: 'a@x.com' }],
    ['a Lead Ads form', { dataSource: 'meta_lead_ads' }], ['a form Zoho names', { leadForm: 'Lumina form' }], ['a social lead id', { socialLeadId: '99' }],
    ['a seller', { ownerIds: ['e1'] }], ['a seller who is only a name', { ownerName: 'Somchai' }],
    ['a deal', { hasDeal: true }], ['a visit', { hasVisit: true }], ['an appointment', { hasAppointment: true }],
  ])('%s makes a lead', (_w, p) => expect(contactKindOf(p)).toBe('lead'));

  it.each([
    ['a name from a chat', { dataSource: 'zoho_import' }], ['no real number', { phone: '-', mobile: '0' }], ['no real address', { email: 'none' }], ['blanks', { ownerName: ' ', leadForm: ' ' }],
  ])('%s is a message contact', (_w, p) => expect(contactKindOf(p)).toBe('message'));

  it('the pile the Zoho import files chats under is not a seller who took them, until somebody did something', () => {
    const piled = { dataSource: 'zoho_import', ownerIds: ['pile'] };
    expect(isLead(piled, ['pile'])).toBe(false);
    for (const o of [{ firstContactedAt: new Date() }, { lastContactedAt: new Date() }, { assignedHere: true }, { ownerIds: ['pile', 'e2'] }]) expect(takenBySeller({ ...piled, ...o }, ['pile'])).toBe(true);
    expect(isLead({ ...piled, dataSource: 'system' }, ['pile'])).toBe(true);
    expect(reachable(piled as never)).toBe(false);
  });

  it('the database is asked the same things', () => {
    const q = leadSql('$1');
    for (const part of ['"phone"', '"mobile"', '"email"', `'meta_lead_ads'`, '"owner_name"', '"owner_ids" <@ $1::text[]', '"bookings"', '"office_visits"', '"appointments"', 'leadForm', 'socialLeadId', `'assign'`]) expect(q).toContain(part);
  });
});

describe('what the address asks for', () => {
  it('newest first; where somebody is waiting, the most urgent first; the person can choose', () => {
    expect((['unassigned', 'mine', 'all', 'due', 'overdue'] as const).map(defaultSort)).toEqual(['newest', 'newest', 'newest', 'urgent', 'urgent']);
    expect(queueFilters({ view: 'all', sort: 'oldest' }).sort).toBe('oldest');
    expect(queueFilters({ view: 'due', sort: 'x; DROP' }).sort).toBe('urgent');
  });
  it('days are Bangkok days, the last one whole; a date that is none is refused', () => {
    expect(queueFilters({ from: '2026-12-01', to: '2026-12-07' }).arrived).toEqual({ gte: new Date('2026-11-30T17:00:00Z'), lt: new Date('2026-12-07T17:00:00Z') });
    expect(() => queueFilters({ from: '2026-02-31' })).toThrow();
    expect(() => queueFilters({ from: '2026-12-07', to: '2026-12-01' })).toThrow();
  });
  it('leads unless messages are asked for; sizes and pages within reason', () => {
    expect(queueFilters({})).toMatchObject({ kind: 'lead', view: 'unassigned', page: 1, pageSize: 50, seller: null });
    expect(queueFilters({ kind: 'message', page: '-3', pageSize: '99999' })).toMatchObject({ kind: 'message', page: 1, pageSize: 50 });
    expect(queueFilters({ seller: 'name: Old Seller' }).seller).toEqual({ name: 'Old Seller' });
  });
});

describe('the statement', () => {
  it('counts every tab of both sections under the same filters as the rows', () => {
    const { sql } = queueSql(queueFilters({ view: 'all', search: 'anna', from: '2026-12-01', seller: 'e1' }), ctx);
    expect(sql.match(/FROM "customer_leads" l/g)).toHaveLength(1); // one reading, so they cannot differ
    for (const k of ['lead', 'message']) for (const v of ['unassigned', 'mine', 'due', 'overdue', 'all']) expect(sql).toContain(`'${k}_${v}'`);
  });
  it('orders, with the id last so no row is on two pages', () => {
    const order = (q: object) => /ORDER BY (\S*q\.[^\n]*?) LIMIT/.exec(queueSql(queueFilters(q), ctx).sql)![1];
    expect(order({ view: 'all' })).toBe('q.arrived DESC, q.id');
    expect(order({ view: 'overdue' })).toBe('q.urgent_at ASC NULLS LAST, q.arrived DESC, q.id');
    expect(order({ view: 'all', sort: 'name' })).toBe('lower(q.name) ASC, q.id');
    expect(queueSql(queueFilters({ page: '3', pageSize: '25' }), ctx).sql).toContain('LIMIT 25 OFFSET 50');
  });
  it('arrival is the day the customer wrote, not the day the record was copied in', () => {
    const p = new Params();
    const and = sharedConditions(queueFilters({ from: '2026-12-01', to: '2026-12-01' }), p, false).join(' AND ');
    expect(and).toContain(`COALESCE(l."original_created_at", l."created_at") >= ($1::timestamptz AT TIME ZONE 'UTC')`);
    expect(p.values).toEqual([new Date('2026-11-30T17:00:00Z'), new Date('2026-12-01T17:00:00Z')]);
  });
  it('every word must be found; nothing typed becomes SQL or a wildcard', () => {
    const f = queueFilters({ search: `Sea 100% o'x` });
    expect(f.words).toEqual(['sea', '100%', `o'x`]);
    const p = new Params();
    expect(sharedConditions(f, p, true)).toHaveLength(4);
    expect(queueSql(f, ctx).sql).not.toContain(`o'x`);
    expect(likePattern('100%_a')).toBe('%100\\%\\_a%');
  });
  it('a word is looked for in everything the row shows', () => {
    const q = wordSql('sea', new Params(), true);
    for (const c of ['"name"', '"phone"', '"mobile"', '"email"', '"source"', '"online_channel"', '"interested_projects"', '"nationality"', '"status"', '"owner_name"', '"nickname"',
      `'campaign'`, `'note'`, '"office_visits"', '"conversation_logs"', '"zoho_activities"', '"wa_messages"', 'x.stage']) expect(q).toContain(c);
  });
  it('a phone number is found however it is written', () => {
    expect(['0812345678', '+66812345678', '081-234-5678', '812345678'].map(phoneDigits)).toEqual(Array(4).fill('812345678'));
    expect(['12', 'a123', 'anna'].map(phoneDigits)).toEqual([null, null, null]);
  });
  it('a seller has what is theirs, and what nobody has here but respond.io assigned to them', () => {
    const where = sharedConditions(queueFilters({ seller: 'e1' }), new Params(), true)[1];
    expect(where).toMatch(/^\(\$1 = ANY \(l\."owner_ids"\) OR \(\(cardinality\(l\."owner_ids"\) = 0 AND .*x\.employee_id = \$1\)\)\)$/s);
  });
  it('counts that did not come are an error, never zeros', () => {
    expect(() => readCounts(null)).toThrow();
    expect(readCounts({ lead_all: 3 }).lead).toMatchObject({ all: 3, due: 0 });
  });
});

describe('a page of the list', () => {
  const lead = (id: string, o = {}) => ({
    id, name: id, phone: null, mobile: null, email: null, source: null, onlineChannel: 'line', dataSource: 'respondio', nationality: null, status: 'active', reportStatus: null, ownerIds: [], ownerName: null,
    createdAt: new Date('2026-12-08T01:00:00Z'), originalCreatedAt: null, importedAt: null, responseDueAt: null, firstContactedAt: null, lastContactedAt: null, nextFollowUpAt: null, interestedIn: null, interestedProjects: [], qualProject: null, ...o,
  });
  const counts = { lead_all: 2, message_all: 7 };
  const service = (o: { rows: any[]; there?: any[]; fail?: string }) => {
    const count = jest.fn(async () => 12);
    const prisma: any = {
      $queryRawUnsafe: async (sql: string) => {
        if (o.fail && sql.includes(o.fail)) throw new Error('down');
        if (sql.includes('json_build_object(')) return [{ counts, ids: o.rows.map((r) => r.id) }];
        return sql.startsWith('SELECT DISTINCT ON') ? o.there ?? [] : [];
      },
      customerLead: { findMany: async () => [...o.rows].reverse() }, customerRecord: { findMany: async () => [] },
      employee: { findMany: async ({ where }: any) => (where.id ? [{ id: 'e1', name: 'Kaew', isActive: true }, { id: 'e2', name: 'Mark', isActive: false }].filter((e) => where.id.in.includes(e.id)) : []) },
      respondIoContact: { count },
      // the lead brief's reads (next plan, how the seller was given): nothing recorded
      ...Object.fromEntries(['conversationLog', 'officeVisit', 'callHistory', 'waMessage', 'appointment', 'booking', 'dealStage', 'auditLog', 'task', 'dealFollowUp', 'user']
        .map((m) => [m, { findMany: async () => [], findFirst: async () => null, findUnique: async () => null }])),
    };
    return { count, list: new OnlineQueueService(prisma, { viewer: async () => ({ employeeId: null }) } as never) };
  };
  const manager = { id: 'u', role: 'manager', activeRole: 'manager' } as never;

  it('keeps the order, names every seller, and shows the stage and the person respond.io has', async () => {
    const { list } = service({
      rows: [lead('b', { ownerIds: ['e1', 'e2'] }), lead('a')],
      there: [{ lead_id: 'b', stage: 'Qualified', employee_id: 'e1' }, { lead_id: 'a', stage: 'New Lead', employee_id: 'e1' }],
    });
    const r = await list.queue(manager, { view: 'all' });
    expect(r.items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(r.items[0]).toMatchObject({ origin: 'respondio', owners: [{ name: 'Kaew', left: false }, { name: 'Mark', left: true }], respondIo: { stage: 'Qualified', seller: null } });
    expect(r.items[1]).toMatchObject({ owners: [], respondIo: { stage: 'New Lead', seller: { id: 'e1', name: 'Kaew' } } });
    expect(r.items[0]).not.toHaveProperty('dataSource');
    expect([r.total, r.byKind.message.all]).toEqual([2, 7]);
  });
  it('says when a record was copied in long after the customer wrote', async () => {
    const wrote = new Date('2026-09-01T00:00:00Z');
    const read = new Date('2026-12-08T04:00:00Z');
    const { list } = service({ rows: [
      lead('zoho', { dataSource: 'zoho_import', originalCreatedAt: wrote, importedAt: read }), lead('new'),
      // made from respond.io: created on the day they wrote, added on the day it was read
      lead('rio', { originalCreatedAt: wrote, createdAt: wrote, importedAt: read }), lead('rio today', { createdAt: read, originalCreatedAt: read, importedAt: read }),
    ] });
    const r = await list.queue(manager, { view: 'all' });
    expect(r.items.map((i) => i.addedAt)).toEqual([new Date('2026-12-08T01:00:00Z'), null, read, null]);
    expect(r.items[2]).not.toHaveProperty('importedAt');
  });
  it('a part that could not be read is named, not shown as nothing', async () => {
    const { list } = service({ rows: [lead('a')], fail: 'zoho_activities' });
    const r = await list.queue(manager, { view: 'all' });
    // the count of contacts reads the same entries, so it is missing too, and says so
    expect(r).toMatchObject({ incomplete: true, missing: ['the last contacts', 'the contact counts and appointments'] });
    expect(r.items[0]).toMatchObject({ last: null, journey: null });
  });
  it('tells managers how many wrote in respond.io and are in neither list; nobody else, and not while hidden', async () => {
    const { list, count } = service({ rows: [] });
    expect((await list.queue(manager, { kind: 'message' })).respondIoOnly).toBe(12);
    expect((await list.queue(manager, {})).respondIoOnly).toBeNull();
    expect((await list.queue({ id: 'u', role: 'sales', activeRole: 'sales' } as never, { kind: 'message' })).respondIoOnly).toBeNull();
    process.env.RESPONDIO_HIDDEN = 'true';
    try { expect((await list.queue(manager, { kind: 'message' })).respondIoOnly).toBeNull(); } finally { delete process.env.RESPONDIO_HIDDEN; }
    expect(count).toHaveBeenCalledTimes(1);
  });
});

it('older records added in a period: respond.io by the import time, every other source as before', async () => {
  let sql = '';
  await olderRecordsAdded({ $queryRawUnsafe: async (q: string) => { sql = q; return [{ leads: 1, messages: 0 }]; } } as never, { gte: new Date(), lt: new Date() }, []);
  const added = `CASE WHEN l."data_source" = 'respondio' THEN COALESCE(l."imported_at", l."created_at") ELSE l."created_at" END`;
  expect(sql.split(added)).toHaveLength(3); // from and to
  expect(sql).toContain('l."original_created_at" < ');
});

describe('the last contact', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 7, h));
  const row = (o: object) => ({ lead_id: 'a', src: 'contact_log', at: at(1), how: 'call', by_id: null, by_name: 'Kaew', text: null, parts: null, is_contact: false, is_words: false, is_found: false, ...o });
  it('when, how and by whom; the newest words beside it, and what a search found', () => {
    const m = shapeLastContacts([row({ at: at(5), is_contact: true }), row({ at: at(3), how: 'note', text: 'wants sea view', is_words: true }), row({ at: at(1), text: 'old budget', is_found: true })] as never, [{ id: 'a', lastContactedAt: null }], ['budget']);
    expect(m.get('a')).toEqual({
      contact: { at: at(5), how: 'Phone call', by: 'Kaew' }, words: { at: at(3), how: 'Note', by: 'Kaew', text: 'wants sea view' }, found: { at: at(1), how: 'Phone call', by: 'Kaew', text: 'old budget' },
    });
  });
  it('the record may know of a later contact than any entry; nothing at all is nothing', () => {
    const m = shapeLastContacts([row({ is_contact: true })] as never, [{ id: 'a', lastContactedAt: at(9) }, { id: 'b', lastContactedAt: null }], []);
    expect(m.get('a')!.contact).toEqual({ at: at(9), how: 'Contact', by: null });
    expect(m.get('b')).toEqual({ contact: null, words: null, found: null });
    // "Answered" and "Not contacted yet" never stand in one row
    expect(shapeLastContacts([], [{ id: 'c', lastContactedAt: null, firstContactedAt: at(4) }], []).get('c')!.contact).toEqual({ at: at(4), how: 'Contact', by: null });
  });
  it('labels, and a long text cut around the word', () => {
    expect([howLabel('zoho', 'call'), howLabel('respondio', 'respondio'), howLabel('office_visit', 'visit')]).toEqual(['Phone call (Zoho)', 'respond.io', 'Visit']);
    expect(excerpt(`${'x '.repeat(2000)}balcony`, ['balcony'])).toMatch(/^….*balcony$/s);
  });
});

describe('the reminder says who is waiting', () => {
  it('leads and message contacts by their own names, and opens the right section', () => {
    const l = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `l${i}` }));
    expect(waitingWords(l(3), new Set(['l0']))).toEqual({ one: 'An online lead', many: '2 online leads and 1 message contact', link: '/online-sale?view=overdue' });
    expect(waitingWords(l(1), new Set(['l0']))).toEqual({ one: 'A message contact', many: '1 message contact', link: '/online-sale?kind=message&view=overdue' });
  });
});

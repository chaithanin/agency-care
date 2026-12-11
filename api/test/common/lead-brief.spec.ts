import {
  LEAD_TALKS_MAX, READS_EVERYTHING, assignedOf, callReached, contactOf, dealOf, leadReader, mayReadLead, nextStepOf, purposeOf,
  readLeadBriefs, stepClock, talksOf, type LeadReader, type StepInput,
} from '../../src/common/lead-brief';

/** What the Dashboard's New Customers list says about each lead (2026-12-08). */

const at = (s: string) => new Date(s);
const step = (p: Partial<StepInput>): StepInput => ({ kind: 'task', id: 't', date: '2026-12-08', time: null, what: 'Call', who: null, ...p });

describe('contacted or not', () => {
  it('is not contacted when nothing says so', () => {
    expect(contactOf([null, undefined])).toEqual({ contacted: false, firstAt: null, lastAt: null });
  });
  it('takes the earliest and the latest, whichever record they come from', () => {
    expect(contactOf([at('2026-12-07T05:00:00Z'), null, at('2026-12-06T05:00:00Z'), at('2026-12-08T05:00:00Z')])).toEqual({
      contacted: true, firstAt: '2026-12-06T05:00:00.000Z', lastAt: '2026-12-08T05:00:00.000Z',
    });
  });
  it('a call nobody answered reached nobody', () => {
    expect(callReached({ status: 'completed', durationSec: 40 })).toBe(true);
    expect(callReached({ status: 'completed', durationSec: 0 })).toBe(false);
    expect(callReached({ status: 'missed' })).toBe(false);
    expect(callReached({ status: 'completed', campaignCallStatus: 'no_answer' })).toBe(false);
  });
});

describe('what was discussed', () => {
  it('is newest first, without empty entries, and the same words once', () => {
    const t = (d: string, text: string) => ({ at: d, how: 'Note', by: null, text });
    expect(talksOf([t('2026-12-01', 'Wants two rooms'), t('2026-12-03', ''), t('2026-12-05', 'wants two ROOMS'), t('2026-12-04', 'Sent the price')]).map((x) => x.at))
      .toEqual(['2026-12-05', '2026-12-04']);
  });
});

describe('the next planned step', () => {
  it('is the nearest from today on, not the nearest to today', () => {
    expect(nextStepOf([step({ id: 'late', date: '2026-12-07' }), step({ id: 'far', date: '2026-12-20' }), step({ id: 'next', date: '2026-12-09' })], '2026-12-08'))
      .toMatchObject({ id: 'next', overdue: false, others: 2 });
  });
  it('is the last one missed when nothing is ahead', () => {
    expect(nextStepOf([step({ id: 'a', date: '2026-12-01' }), step({ id: 'b', date: '2026-12-05' })], '2026-12-08')).toMatchObject({ id: 'b', overdue: true });
  });
  it('prefers the task to the bare follow-up date of the same day', () => {
    expect(nextStepOf([step({ kind: 'follow_up', id: null }), step({ kind: 'task', id: 't1' })], '2026-12-08')).toMatchObject({ kind: 'task', id: 't1' });
  });
  it('is nothing when nothing is planned', () => expect(nextStepOf([], '2026-12-08')).toBeNull());
  it('gives no hour to a follow-up saved as a bare date', () => {
    expect(stepClock(at('2026-12-08T00:00:00Z'))).toBeNull();
    expect(stepClock(at('2026-12-07T17:00:00Z'))).toBeNull();
    expect(stepClock(at('2026-12-08T07:30:00Z'))).toBe('14:30');
  });
});

describe('the pipeline', () => {
  const stages = new Map([['open', { label: 'Open', closed: false }], ['cancelled', { label: 'Cancelled', closed: true }], ['holding_reservation', { label: 'Holding / Reservation', closed: false }]]);
  const deal = (id: string, status: string, day: string, subStatus: string | null = null) => ({ id, bookingNo: `B-${id}`, status, subStatus, createdAt: at(`${day}T00:00:00Z`) });
  it('is the deal still being worked, though a closed one is newer', () => {
    expect(dealOf([deal('1', 'open', '2026-12-01'), deal('2', 'cancelled', '2026-12-05')], stages)).toEqual({ id: '1', bookingNo: 'B-1', stage: 'Open', others: 1 });
  });
  it('says Holding or Reservation, not the merged column', () => {
    expect(dealOf([deal('1', 'holding_reservation', '2026-12-01', 'reservation')], stages)?.stage).toBe('Reservation');
  });
  it('is nothing without a deal', () => expect(dealOf([], stages)).toBeNull());
});

describe('assigned automatically or by a person', () => {
  const osman = { name: 'Osman', code: 'Osman' };
  const nicky = { name: 'Nicky', code: 'SALE-Nicky' };
  const log = (action: string, by: string | null, sales?: string) => ({ action, at: at('2026-12-07T05:00:00Z'), by, sales });

  it('nobody yet', () => expect(assignedOf({ owners: [], log: [] }).how).toBe('nobody'));
  it('respond.io: automatic, until somebody here gives the customer to another seller; not named while it is hidden', () => {
    const at = { owners: [osman], dataSource: 'respondio' };
    expect(assignedOf({ ...at, log: [] })).toEqual({ how: 'automatic', by: 'respond.io', at: null });
    expect(assignedOf({ ...at, log: [log('assign', 'Nina', 'Nicky → Osman')] })).toMatchObject({ how: 'by_person', by: 'Nina' });
    process.env.RESPONDIO_HIDDEN = 'true';
    try { expect(assignedOf({ ...at, log: [] })).toEqual({ how: 'automatic', by: null, at: null }); } finally { delete process.env.RESPONDIO_HIDDEN; }
  });
  it('automatic: the seller came from Zoho with the lead', () => {
    expect(assignedOf({ owners: [osman], dataSource: 'zoho_import', zohoOwner: 'Moonoy Admin', log: [] })).toMatchObject({ how: 'automatic', by: 'Zoho' });
  });
  it('by a person, once somebody gave the Zoho lead to another seller', () => {
    expect(assignedOf({ owners: [nicky], dataSource: 'zoho_import', zohoOwner: 'Osman', log: [log('assign', 'Nina', 'Osman → Nicky')] }))
      .toEqual({ how: 'by_person', by: 'Nina', at: '2026-12-07T05:00:00.000Z' });
  });
  it('a change of the closer only is not an assignment of the seller', () => {
    expect(assignedOf({ owners: [osman], dataSource: 'zoho_import', zohoOwner: 'Osman', log: [log('assign', 'Nina')] }).how).toBe('automatic');
  });
  it('at registration, by whoever registered the customer', () => {
    expect(assignedOf({ owners: [nicky], dataSource: 'system', log: [log('create', 'Nicky')] })).toMatchObject({ how: 'registration', by: 'Nicky' });
  });
  it('the online-lead rules (2026-12-10): automatic, on arrival with nobody\'s name, or applied by the manager who applied them', () => {
    const ruled = (by: string | null, sales: string, rule: string) => ({ ...log('assign', by, sales), rule });
    expect(assignedOf({ owners: [osman], dataSource: 'meta_lead_ads', log: [ruled(null, '— → Osman', 'Russian-speaking')] }))
      .toEqual({ how: 'automatic', by: null, at: '2026-12-07T05:00:00.000Z', rule: 'Russian-speaking' });
    expect(assignedOf({ owners: [nicky], log: [ruled('Nina', '— → Nicky', 'Other foreigners, shared across the online team')] }))
      .toEqual({ how: 'automatic', by: 'Nina', at: '2026-12-07T05:00:00.000Z', rule: 'Other foreigners, shared across the online team' });
    // a person who gave the lead to somebody else after the rules: by that person
    expect(assignedOf({ owners: [nicky], log: [ruled(null, '— → Osman', 'Russian-speaking'), log('assign', 'Nina', 'Osman → Nicky')] }))
      .toEqual({ how: 'by_person', by: 'Nina', at: '2026-12-07T05:00:00.000Z' });
    // the rules' entry no longer explains today's seller: not recorded, never "the rules"
    expect(assignedOf({ owners: [nicky], log: [ruled(null, '— → Osman', 'Russian-speaking')] }).how).toBe('not_recorded');
    // a blank mark is no mark
    expect(assignedOf({ owners: [osman], log: [ruled('Nina', '— → Osman', '  ')] })).toEqual({ how: 'by_person', by: 'Nina', at: '2026-12-07T05:00:00.000Z' });
  });
  it('is never guessed', () => {
    // the last entry ends at another seller: something that writes no entry changed it since
    expect(assignedOf({ owners: [osman], log: [log('assign', 'Nina', 'Osman → Nicky')] }).how).toBe('not_recorded');
    expect(assignedOf({ owners: [nicky], dataSource: 'zoho_import', zohoOwner: 'Osman', log: [] }).how).toBe('not_recorded');
    expect(assignedOf({ owners: [nicky], dataSource: 'meta_lead_ads', log: [] }).how).toBe('not_recorded');
    expect(assignedOf({ owners: [], ownerName: 'Somchai', log: [] }).how).toBe('not_recorded');
  });
});

describe('the purpose', () => {
  it('is the purchase purpose, then what they came for, without how they arrived', () => {
    expect(purposeOf({ qualPurpose: 'own_stay', tokens: ['agency_appointment', 'buy_condo', 'buy_condo'] })).toBe('Own stay, Buy condo');
  });
  it('is null when nobody recorded one', () => expect(purposeOf({ tokens: ['walk_in'] })).toBeNull());
});

describe('who may read what was discussed', () => {
  // The shared sight (owner, 2026-12-10 — common/customer-sight.ts): only the leader SET on a team
  // reads the team's notes; an ordinary teammate reads their own and their deals' only.
  const teamLead: LeadReader = {
    everything: false,
    sight: { all: false, employeeIds: ['e-c', 'e-a'], userIds: ['u-c', 'u-a'], teamIds: ['team-a'], dealLeadIds: ['L-deal'], dealAgencyIds: [] },
  };
  const teammate: LeadReader = {
    everything: false,
    sight: { all: false, employeeIds: ['e-a'], userIds: ['u-a'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] },
  };
  it('a manager, everybody; a team lead, their team and the deals they work', () => {
    expect(mayReadLead(READS_EVERYTHING, { id: 'L1', ownerIds: ['e-z'] })).toBe(true);
    expect(mayReadLead(teamLead, { id: 'L1', ownerIds: ['e-a'] })).toBe(true);
    expect(mayReadLead(teamLead, { id: 'L1', ownerIds: ['e-z'], teamId: 'team-a' })).toBe(true);
    expect(mayReadLead(teamLead, { id: 'L1', ownerIds: ['e-z'], closerIds: ['e-c'] })).toBe(true);
    expect(mayReadLead(teamLead, { id: 'L-deal', ownerIds: ['e-z'] })).toBe(true);
    expect(mayReadLead(teamLead, { id: 'L1', ownerIds: ['e-z'] }, [{ closerId: 'u-c' }])).toBe(true);
    expect(mayReadLead(teamLead, { id: 'L1', ownerIds: ['e-z'] }, [{ closerId: 'u-x' }])).toBe(false);
  });
  it('NEGATIVE - an ordinary teammate no longer reads the team\'s notes (2026-12-10)', () => {
    expect(mayReadLead(teammate, { id: 'L1', ownerIds: ['e-c'], teamId: 'team-a' })).toBe(false);
    expect(mayReadLead(teammate, { id: 'L1', ownerIds: ['e-a'] })).toBe(true);
  });
  it('nobody signed in reads nothing, and two empty teams are not the same team', async () => {
    expect(mayReadLead(await leadReader({} as never, null), { id: 'L1', ownerIds: [], teamId: null })).toBe(false);
  });
  it('a manager reads everything; a closer by role alone does not (the closer role no longer opens the company)', async () => {
    const db = {
      employee: { findFirst: async () => null, findMany: async () => [] },
      team: { findMany: async () => [] },
      booking: { findMany: async () => [] },
    } as never;
    expect((await leadReader(db, { id: 'u', role: 'manager' })).everything).toBe(true);
    expect((await leadReader(db, { id: 'u', role: 'closer' })).everything).toBe(false);
    // Online Sale is an ordinary seller here; the Online Leads page passes READS_EVERYTHING itself
    expect((await leadReader(db, { id: 'u', role: 'sales' })).everything).toBe(false);
  });
});

describe('readLeadBriefs', () => {
  const lead = (id: string, p: Record<string, unknown> = {}) => ({
    id, nationality: null, qualPurpose: null, status: 'active', ownerIds: ['e1'], closerIds: [], ownerName: null, teamId: null, dataSource: 'system',
    note: null, createdAt: at('2026-12-07T03:00:00Z'), firstContactedAt: null, lastContactedAt: null, nextFollowUpAt: null, ...p,
  });
  function fakeDb(rows: Record<string, unknown[]>) {
    const asked: { table: string; args: any }[] = [];
    const db = new Proxy({}, {
      get: (_t, table: string) => ({ findMany: async (args: any) => { asked.push({ table, args }); return rows[table] ?? []; } }),
    });
    return { db: db as never, asked };
  }
  const seenTasks = { privateOwnerId: null };
  const run = (db: never, ids: string[], reader = READS_EVERYTHING) => readLeadBriefs(db, ids, { seenTasks, reader, today: '2026-12-08' });

  it('asks a fixed number of questions, however many leads there are', async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `l${i}`);
    const one = fakeDb({ customerLead: [lead('l0')] });
    const many = fakeDb({ customerLead: ids.map((id) => lead(id)) });
    await run(one.db, ['l0']);
    expect((await run(many.db, ids)).size).toBe(300);
    expect(many.asked.length).toBe(one.asked.length);
  });

  it('puts every record with its own lead', async () => {
    const { db, asked } = fakeDb({
      customerLead: [lead('l1', { nationality: 'India', qualPurpose: 'investment' }), lead('l2', { ownerIds: [] })],
      customerRecord: [
        { customerLeadId: 'l1', kind: 'contact_log', data: { method: 'whatsapp', note: 'Asked for the price list' }, createdById: 'u1', createdAt: at('2026-12-07T06:00:00Z') },
        { customerLeadId: 'l2', kind: 'contact_log', data: { method: 'note', note: 'No answer' }, createdById: 'u1', createdAt: at('2026-12-07T06:00:00Z') },
      ],
      booking: [{ id: 'd1', leadId: 'l1', bookingNo: 'BK-1', status: 'open', subStatus: null, createdAt: at('2026-12-07T03:00:00Z'), nextFollowUpAt: null, saleId: 'u1', closerId: null, createdById: null, holdNote: null, holdNoteAt: null, holdNoteById: null }],
      dealStage: [{ key: 'open', label: 'Open', isWon: false, isLost: false }],
      task: [{ id: 't1', title: 'Call again', dueDate: at('2026-12-10T00:00:00Z'), dueTime: '10:00', customerLeadId: null, dealId: 'd1', assignedTo: { name: 'Osman' } }],
      employee: [{ id: 'e1', name: 'Osman', code: 'Osman' }],
      user: [{ id: 'u1', name: 'Osman' }],
    });
    const briefs = await run(db, ['l1', 'l2']);
    expect(briefs.get('l1')).toMatchObject({
      nationality: 'India', purpose: 'Investment', restricted: false,
      contact: { contacted: true, lastAt: '2026-12-07T06:00:00.000Z' },
      discussed: [{ how: 'WhatsApp', by: 'Osman', text: 'Asked for the price list' }],
      next: { kind: 'task', id: 't1', date: '2026-12-10', time: '10:00', who: 'Osman' },
      deal: { id: 'd1', stage: 'Open' },
    });
    // "no answer" was written down, and is not a contact
    expect(briefs.get('l2')).toMatchObject({ nationality: null, contact: { contacted: false }, discussedTotal: 1, next: null, deal: null, assigned: { how: 'nobody' } });
    // a task somebody keeps private is left out by the database, with the viewer's own condition
    expect(asked.find((a) => a.table === 'task')!.args.where.AND).toContain(seenTasks);
  });

  it('a visit booked for later is a plan, not a contact', async () => {
    const visit = (visitAt: Date) => ({ id: 'v1', leadId: 'l1', visitAt, purpose: null, saleId: null, createdById: null, nextVisitDate: null, nextPlanStatus: null });
    const contacted = async (visitAt: Date) => (await run(fakeDb({ customerLead: [lead('l1')], officeVisit: [visit(visitAt)] }).db, ['l1'])).get('l1')!.contact!.contacted;
    expect(await contacted(new Date(Date.now() - 3600_000))).toBe(true);
    expect(await contacted(new Date(Date.now() + 86_400_000))).toBe(false);
  });

  it('keeps the newest entries and says how many there are', async () => {
    const { db } = fakeDb({
      customerLead: [lead('l1')],
      customerRecord: Array.from({ length: 9 }, (_, i) => ({ customerLeadId: 'l1', kind: 'conversation', data: { note: `note ${i}` }, createdById: null, createdAt: at(`2026-12-0${i + 1}T00:00:00Z`) })),
    });
    const b = (await run(db, ['l1'])).get('l1')!;
    expect(b.discussed).toHaveLength(LEAD_TALKS_MAX);
    expect(b.discussed[0].text).toBe('note 8');
    expect(b.discussedTotal).toBe(9);
  });

  it('gives a team lead no words, contact, step or deal of another team\'s customer', async () => {
    const { db } = fakeDb({
      customerLead: [lead('l1', { lastContactedAt: at('2026-12-07T06:00:00Z'), nextFollowUpAt: at('2026-12-10T06:00:00Z') })],
      customerRecord: [{ customerLeadId: 'l1', kind: 'conversation', data: { note: 'private words' }, createdById: null, createdAt: at('2026-12-07T00:00:00Z') }],
    });
    const b = (await run(db, ['l1'], { everything: false, sight: { all: false, employeeIds: ['e9'], userIds: ['u9'], teamIds: ['tz'], dealLeadIds: [], dealAgencyIds: [] } })).get('l1')!;
    expect(b).toMatchObject({ restricted: true, contact: null, discussed: [], next: null, deal: null });
  });

  it('a failed read is an error, never "Not contacted"', async () => {
    const { db } = fakeDb({ customerLead: [lead('l1')] });
    const broken = new Proxy(db as object, { get: (t, k: string) => (k === 'waMessage' ? { findMany: async () => { throw new Error('pool'); } } : (t as any)[k]) });
    await expect(run(broken as never, ['l1'])).rejects.toThrow('pool');
  });
});

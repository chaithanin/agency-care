import { readFileSync } from 'fs';
import { join } from 'path';
import { countFollowUps, deadlineState, parseFollowUp, parseHoldChange } from '../../src/deals/hold-follow-up.rules';
import { HoldFollowUpService } from '../../src/deals/hold-follow-up.service';

/**
 * Holding (owner, 2026-12-05): "show the staff photo face, show why its still on hold? usually
 * holding have deadline ... show how many time we follow up with agency and customer ... communicate
 * on the follow up of the holding with the related team member here, have option here to update the
 * holding status from holding to sold, or cancel and show why in the reports".
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

describe('where a hold stands against its deadline', () => {
  it('no deadline, fine, soon, today, past it', () => {
    expect(deadlineState(null, '2026-12-05')).toEqual({ state: 'none', days: null });
    expect(deadlineState('2026-12-20', '2026-12-05')).toEqual({ state: 'ok', days: 15 });
    expect(deadlineState('2026-12-08', '2026-12-05')).toEqual({ state: 'soon', days: 3 });
    expect(deadlineState('2026-12-05', '2026-12-05')).toEqual({ state: 'today', days: 0 });
    expect(deadlineState('2026-12-03', '2026-12-05')).toEqual({ state: 'overdue', days: -2 });
  });
});

describe('what a follow-up and a hold change must hold', () => {
  it('with the customer or the agency, how, and what was said', () => {
    expect(parseFollowUp({ withWhom: 'agency', channel: 'line', note: ' Asked for one more week ' }))
      .toEqual({ withWhom: 'agency', channel: 'line', note: 'Asked for one more week' });
    expect(parseFollowUp({ withWhom: 'customer', note: 'x' }).channel).toBeNull();
  });
  it('NEGATIVE - nobody, an unknown channel, or nothing said is refused', () => {
    expect(() => parseFollowUp({ withWhom: 'boss', note: 'x' })).toThrow(/customer or the agency/);
    expect(() => parseFollowUp({ withWhom: 'customer', channel: 'pigeon', note: 'x' })).toThrow(/call, LINE/);
    expect(() => parseFollowUp({ withWhom: 'customer', note: '  ' })).toThrow(/what was said/);
  });
  it('why it is on hold and its deadline; NEGATIVE - a bad day or nothing to change', () => {
    expect(parseHoldChange({ holdNote: ' Bank approval ', expireDate: '2026-12-19' }))
      .toEqual({ holdNote: 'Bank approval', expireDate: new Date('2026-12-19T00:00:00.000Z') });
    expect(parseHoldChange({ holdNote: '', expireDate: '' })).toEqual({ holdNote: null, expireDate: null });
    expect(() => parseHoldChange({ expireDate: '2026-02-30' })).toThrow(/deadline day/);
    expect(() => parseHoldChange({})).toThrow(/Nothing to change/);
  });
});

describe('how many follow-ups, with whom', () => {
  const since = new Date('2026-12-01T00:00:00Z');
  it('recorded ones plus calls with the customer or the agency since the hold began', () => {
    const r = countFollowUps(
      [{ withWhom: 'customer', createdAt: new Date('2026-12-02T03:00:00Z') }, { withWhom: 'agency', createdAt: new Date('2026-12-03T03:00:00Z') }],
      [
        { leadId: 'L1', agencyId: null, createdAt: new Date('2026-12-04T03:00:00Z') },
        { leadId: null, agencyId: 'A1', createdAt: new Date('2026-12-04T05:00:00Z') },
        { leadId: 'L1', agencyId: 'A1', createdAt: new Date('2026-12-04T06:00:00Z') }, // both: counts once, for the customer
      ],
      { leadId: 'L1', agencyId: 'A1', since },
    );
    expect(r).toEqual({ customer: 3, agency: 2, total: 5, calls: 3, lastAt: new Date('2026-12-04T06:00:00Z') });
  });
  it('NEGATIVE - calls before the hold, or with somebody else, do not count', () => {
    const r = countFollowUps([], [
      { leadId: 'L1', agencyId: null, createdAt: new Date('2026-11-20T00:00:00Z') },
      { leadId: 'L9', agencyId: 'A9', createdAt: new Date('2026-12-04T00:00:00Z') },
    ], { leadId: 'L1', agencyId: 'A1', since });
    expect(r).toEqual({ customer: 0, agency: 0, total: 0, calls: 0, lastAt: null });
  });
});

const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const SELLER = { id: 'u-sam', role: 'sales', activeRole: 'sales', employeeId: 'e-sam' } as never;

function db(over: Record<string, any> = {}) {
  const audits: any[] = [];
  const updates: any[] = [];
  const created: any[] = [];
  const deal = (id: string, saleId: string) => ({
    id, expireDate: new Date('2026-12-03T00:00:00Z'), holdNote: null, holdNoteAt: null, holdNoteById: null,
    leadId: `L-${id}`, agencyId: 'A1', saleId, closerId: null, stageChangedAt: new Date('2026-11-25T00:00:00Z'),
    createdAt: new Date('2026-11-01T00:00:00Z'), projectId: null, unitIds: [], unitId: null,
  });
  const prisma: any = {
    booking: {
      // The summary asks by id. Anything else is a read of the seller's deals - the sight's deal read
      // and visibleDealIds, which since 2026-12-10 ask the deals board's rule (deals/deal-sight.ts) -
      // and the seller is on d-sam only.
      findMany: async (a: any) => (a.where.id?.in
        ? (a.where.id.in as string[]).map((id) => deal(id, id === 'd-sam' ? 'u-sam' : 'u-other'))
        : [deal('d-sam', 'u-sam')]),
      findFirst: async (a: any) => deal(a.where.id, a.where.id === 'd-sam' ? 'u-sam' : 'u-other'),
      findUnique: async (a: any) => (a.select?.holdNote && !a.select?.leadId ? { holdNote: null, expireDate: null } : deal(a.where.id, 'u-sam')),
      update: async (a: any) => { updates.push(a); return {}; },
    },
    // the sight's own reads: the seller's employee record, no team led, none of their customers
    employee: { findUnique: async () => ({ id: 'e-sam', teamId: null, position: 'sales' }), findFirst: async () => null, findMany: async () => [] },
    team: { findMany: async () => [] },
    customerLead: { findMany: async () => [], findUnique: async () => null },
    dealFollowUp: {
      findMany: async () => [{ id: 'f1', bookingId: 'd-sam', withWhom: 'agency', channel: 'line', note: 'More time', byId: 'u-sam', createdAt: new Date('2026-11-28T00:00:00Z') }],
      create: async (a: any) => { created.push(a.data); return { id: 'f-new' }; },
    },
    callHistory: { findMany: async () => [] },
    feedComment: { findMany: async () => [{ feedId: 'bk-d-sam' }, { feedId: 'bk-d-sam' }] },
    user: { findMany: async () => [{ id: 'u-sam', name: 'Sam', photoUrl: 'sam.jpg' }] },
    project: { findMany: async () => [] }, unit: { findMany: async () => [] }, leadStatusHistory: { findMany: async () => [] },
    ...over,
  };
  const audit = { log: async (...a: unknown[]) => { audits.push(a); } };
  return { svc: new HoldFollowUpService(prisma, audit as never), audits, updates, created };
}

describe('the Holding tab reads the follow-up side of each deal', () => {
  it('faces, deadline, follow-ups and the conversation size', async () => {
    const { svc } = db();
    const { rows } = await svc.summary(MANAGER, ['d-sam']);
    expect(rows[0]).toMatchObject({
      dealId: 'd-sam', deadline: '2026-12-03', state: 'overdue',
      followUps: { customer: 0, agency: 1, total: 1 }, comments: 2,
      sale: { id: 'u-sam', name: 'Sam', photoUrl: 'sam.jpg' },
    });
  });
  it('NEGATIVE - a seller sees only their own deals, and an agency login none', async () => {
    const { svc } = db();
    const { rows } = await svc.summary(SELLER, ['d-sam', 'd-other']);
    expect(rows.map((r) => r.dealId)).toEqual(['d-sam']);
    await expect(svc.summary({ id: 'u-ag', role: 'agency_user' } as never, ['d-sam'])).rejects.toThrow(/agency accounts/);
  });
});

describe('recording follow-ups and why it is on hold', () => {
  it('a follow-up is stored with who recorded it and goes into the deal history', async () => {
    const t = db();
    await t.svc.addFollowUp(SELLER, 'd-sam', { withWhom: 'customer', channel: 'call', note: 'Bank approves next week' });
    expect(t.created).toEqual([{ bookingId: 'd-sam', withWhom: 'customer', channel: 'call', note: 'Bank approves next week', byId: 'u-sam' }]);
    expect(t.audits[0]).toEqual(['u-sam', 'update', 'deal', 'd-sam', { action: 'hold_follow_up', withWhom: 'customer', channel: 'call' }]);
  });
  it('why it is on hold is stamped with who and when, and the change is in the deal history', async () => {
    const t = db();
    await t.svc.updateHold(SELLER, 'd-sam', { holdNote: 'Waiting for the bank', expireDate: '2026-12-12' });
    expect(t.updates[0].data).toMatchObject({ holdNote: 'Waiting for the bank', holdNoteById: 'u-sam', expireDate: new Date('2026-12-12T00:00:00.000Z') });
    expect(t.updates[0].data.holdNoteAt).toBeInstanceOf(Date);
    expect(t.audits[0][4]).toMatchObject({ action: 'hold', changes: expect.arrayContaining(['holdNote', 'expireDate']) });
  });
  it('NEGATIVE - somebody else\'s deal is refused before anything is written', async () => {
    const t = db();
    await expect(t.svc.addFollowUp(SELLER, 'd-other', { withWhom: 'customer', note: 'x' })).rejects.toThrow(/not one of your deals/);
    expect(t.created).toEqual([]);
  });
});

describe('deals that left the hold, and why', () => {
  it('sold and cancelled from the stage history; the reason given at the move, else the deal\'s own', async () => {
    const t = db({
      dealStage: { findMany: async () => [{ key: 'won', label: 'Sold', isWon: true, isLost: false }, { key: 'lost', label: 'Cancelled', isWon: false, isLost: true }] },
      leadStatusHistory: {
        findMany: async () => [
          { bookingId: 'd1', newStage: 'lost', reason: 'Customer chose another project', changedById: 'u-sam', changedAt: new Date('2026-12-04T00:00:00Z') },
          { bookingId: 'd2', newStage: 'lost', reason: null, changedById: null, changedAt: new Date('2026-12-03T00:00:00Z') },
          { bookingId: 'd3', newStage: 'won', reason: null, changedById: null, changedAt: new Date('2026-12-02T00:00:00Z') },
        ],
      },
      booking: {
        findMany: async () => [
          { id: 'd1', bookingNo: 'B1', customerName: 'Lee', projectName: 'Sea View', unit: 'A1', agencyId: null, saleId: 'u-sam', lostReason: null },
          { id: 'd2', bookingNo: 'B2', customerName: 'Kim', projectName: null, unit: null, agencyId: null, saleId: null, lostReason: 'Loan refused' },
          { id: 'd3', bookingNo: 'B3', customerName: 'Ann', projectName: null, unit: null, agencyId: null, saleId: null, lostReason: null },
        ],
      },
      agency: { findMany: async () => [] },
    });
    const r = await t.svc.released(MANAGER, '30');
    expect(r).toMatchObject({ days: 30, sold: 1, cancelled: 2 });
    expect(r.rows.map((x) => [x.bookingNo, x.outcome, x.reason])).toEqual([
      ['B1', 'cancelled', 'Customer chose another project'], ['B2', 'cancelled', 'Loan refused'], ['B3', 'sold', null],
    ]);
  });
});

describe('wired', () => {
  it('the columns, the table, the routes', () => {
    const boot = read('api', 'src', 'prisma', 'prisma.service.ts');
    expect(boot).toContain('ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "hold_note" TEXT');
    expect(boot).toContain('CREATE TABLE IF NOT EXISTS "deal_follow_ups"');
    const mod = read('api', 'src', 'deals', 'deals.module.ts');
    expect(mod).toContain('controllers: [DealsController, HoldFollowUpController],');
    expect(mod).toContain('HoldFollowUpService],');
    expect(read('api', 'src', 'deals', 'hold-follow-up.service.ts')).toContain("@Controller('holds')");
  });
  it('the Holding tab: faces, deadline, why, follow-ups, the dialog, and the left-the-hold list', () => {
    const p = read('web', 'src', 'components', 'BoardHoldingPanel.tsx');
    expect(p).toContain("api.get<{ rows: HoldSummary[] }>('/holds/summary'");
    expect(p).toContain("api.get<Released>('/holds/released'");
    expect(p).toContain('<HoldFollowUpDialog deal={opened}');
    const d = read('web', 'src', 'components', 'holding', 'HoldFollowUpDialog.tsx');
    expect(d).toContain('<FeedComments feedId={`bk-${deal.id}`} />');
    expect(d).toContain("await api.patch(`/deals/${deal.id}/stage`, { stage: lost.key, reason: reason.trim() });");
    expect(d).toContain('navigate(`/deals?open=${deal.id}`)');
  });
});

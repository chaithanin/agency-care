import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { DealsService } from './deals.service';

/**
 * Deal cards · Batch A + B (owner, 2026-09-29).
 *
 * - The board sends each card its customer's nationality and budget.
 * - "Missing info" narrows the board to deals whose customer still needs a nationality or a budget
 *   RANGE — an old free-text budget counts as missing — and the column and board totals follow.
 * - The deal dialog can save only one of the ranges (or clear it); the budget lands on the customer.
 */

const MANAGER = { id: 'u-mgr', name: 'Manager', role: 'manager', activeRole: 'manager' } as never;

const STAGES = [{ key: 'open', label: 'Open', isActive: true, isWon: false, isLost: false, sortOrder: 10 }];

const deal = (id: string, leadId: string | null, price: number) => ({
  id, bookingNo: id, dealName: null, status: 'open', subStatus: null, customerName: id, customerPhone: null,
  agencyId: null, agentName: null, interestedProjects: [], projectName: null, saleId: null, closerId: null,
  unitCount: 1, sellingPrice: price, discount: 0, labels: [], probability: null, nextFollowUpAt: null,
  updatedAt: new Date(), leadId, isRepeat: false, customerSource: null, deletedAt: null,
});

const LEADS = [
  { id: 'l-full', name: 'A', status: 'active', dealStages: [], quotationStatus: null, ownerIds: [], closerIds: [], leadType: null, nationality: 'Russia', qualBudget: '5–8 MB' },
  { id: 'l-nonat', name: 'B', status: 'active', dealStages: [], quotationStatus: null, ownerIds: [], closerIds: [], leadType: null, nationality: null, qualBudget: '2–5 MB' },
  { id: 'l-typed', name: 'C', status: 'active', dealStages: [], quotationStatus: null, ownerIds: [], closerIds: [], leadType: null, nationality: 'India', qualBudget: '5 MB' },
  { id: 'l-empty', name: 'D', status: 'active', dealStages: [], quotationStatus: null, ownerIds: [], closerIds: [], leadType: null, nationality: ' ', qualBudget: null },
];
const DEALS = [
  deal('full', 'l-full', 1_000_000),     // has both
  deal('nonat', 'l-nonat', 2_000_000),   // no nationality
  deal('typed', 'l-typed', 3_000_000),   // budget typed before the ranges → still needs a range
  deal('empty', 'l-empty', 4_000_000),   // neither (a blank nationality is nothing)
  deal('nolead', null, 5_000_000),       // no customer linked → missing both
];

function boardDb() {
  return {
    dealStage: { findMany: jest.fn().mockResolvedValue(STAGES) },
    booking: { findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where?.leadId ? [] : DEALS)) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findMany: jest.fn().mockResolvedValue(LEADS) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}

const make = (db: any) => {
  const svc = new DealsService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
  (svc as any).getSettings = async () => ({ startDate: null });
  return svc;
};
const ids = (b: any) => b.columns[0].deals.map((d: any) => d.id);

describe('the board sends nationality and budget', () => {
  it('from the linked customer, and nothing for a deal with no customer', async () => {
    const b: any = await make(boardDb()).board(MANAGER, {});
    const byId = Object.fromEntries(b.columns[0].deals.map((d: any) => [d.id, d]));
    expect(byId.full).toMatchObject({ nationality: 'Russia', budget: '5–8 MB' });
    expect(byId.typed).toMatchObject({ nationality: 'India', budget: '5 MB' }); // old text is shown as typed
    expect(byId.nolead).toMatchObject({ nationality: null, budget: null });
  });
});

describe('Missing info filter', () => {
  it('off: every deal', async () => {
    expect(ids(await make(boardDb()).board(MANAGER, {}))).toEqual(['full', 'nonat', 'typed', 'empty', 'nolead']);
  });

  it('nationality: no nationality, a blank one, or no customer', async () => {
    expect(ids(await make(boardDb()).board(MANAGER, { missing: 'nationality' }))).toEqual(['nonat', 'empty', 'nolead']);
  });

  it('budget is no longer a filter, because it is no longer required (owner, 2026-10-30)', async () => {
    // It was dropped after measurement: the ONLY blank on 61 of 532 incomplete deals, and read by
    // no report, chart or filter in the application. A filter for it would now match nothing —
    // a control that can only ever return an empty board.
    // an unknown filter value falls through to 'any', so asking for it shows the whole board
    expect(ids(await make(boardDb()).board(MANAGER, { missing: 'budget' })))
      .toEqual(ids(await make(boardDb()).board(MANAGER, { missing: 'any' })));
    // and the board no longer offers it as a choice
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'DealsPage.tsx'), 'utf8');
    const labels = page.slice(page.indexOf('const MISSING_LABEL'), page.indexOf('};', page.indexOf('const MISSING_LABEL')));
    expect(labels).toMatch(/nationality:/);
    expect(labels).not.toMatch(/budget:/);
  });

  it('customer: anything whose CUSTOMER still needs a nationality', async () => {
    // this was `missing: 'any'` until 2026-10-26, when "all information" stopped meaning two
    // fields on the customer. Budget left the list on 2026-10-30, so nationality is what is left.
    expect(ids(await make(boardDb()).board(MANAGER, { missing: 'customer' }))).toEqual(['nonat', 'empty', 'nolead']);
  });

  it('any: anything with ANY blank field, including a deal whose customer is complete', async () => {
    // `full` has both customer fields, and is still missing a phone, a salesperson, a project, a
    // quota and a next follow-up — which is exactly what the owner asked to be chased for.
    expect(ids(await make(boardDb()).board(MANAGER, { missing: 'any' })))
      .toEqual(['full', 'nonat', 'typed', 'empty', 'nolead']);
  });

  it('deal: the fields on the deal itself, not on the customer', async () => {
    expect(ids(await make(boardDb()).board(MANAGER, { missing: 'deal' })))
      .toEqual(['full', 'nonat', 'typed', 'empty', 'nolead']);
  });

  it('each card says WHICH fields are blank, not only that something is', async () => {
    const b: any = await make(boardDb()).board(MANAGER, {});
    const full = b.columns[0].deals.find((d: any) => d.id === 'full');
    const keys = full.missingFields.map((m: any) => m.key);
    expect(keys).toContain('customerPhone');
    expect(keys).toContain('saleId');
    expect(keys).toContain('nextFollowUp');
    // its customer IS complete, so neither customer field is listed
    expect(keys).not.toContain('nationality');
  });

  it('column and board totals count only what is shown', async () => {
    const b: any = await make(boardDb()).board(MANAGER, { missing: 'nationality' });
    // nonat (2M) + empty (4M) + nolead (5M) — the three the filter shows, and nothing else
    expect(b.columns[0].count).toBe(3);
    expect(b.columns[0].value).toBe(11_000_000);
    // `value` is the SALES total (A2, 2026-10-08) and a lease is counted beside it. None of these
    // fixtures is a rental, so both rental figures are 0 — which is also the assertion that a book
    // with no rentals reports exactly what it reported before rentals existed.
    expect(b.totals).toEqual({ count: 3, units: 3, value: 11_000_000, rentalValue: 0, rentalDeals: 0 });
  });
});

describe('saving a budget from the deal dialog', () => {
  const BEFORE = { ...deal('d1', 'lead1', 1), saleId: 'u-mgr', createdById: 'u-mgr' };
  const saveDb = () => ({
    booking: { findUnique: jest.fn().mockResolvedValue(BEFORE), update: jest.fn() },
    customerLead: { update: jest.fn().mockResolvedValue({}), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  } as any);
  const run = async (budget: unknown) => {
    const db = saveDb();
    const svc = make(db);
    (svc as any).detail = jest.fn().mockResolvedValue({ ok: true });
    await svc.update(MANAGER, 'd1', { budget });
    return db;
  };

  it('a range is written to the customer', async () => {
    const db = await run('8–13 MB');
    expect(db.customerLead.update).toHaveBeenCalledWith({ where: { id: 'lead1' }, data: { qualBudget: '8–13 MB' } });
  });

  it('blank clears it', async () => {
    const db = await run('');
    expect(db.customerLead.update).toHaveBeenCalledWith({ where: { id: 'lead1' }, data: { qualBudget: null } });
  });

  it('anything that is not a range is refused, before anything is written', async () => {
    const db = saveDb();
    const svc = make(db);
    await expect(svc.update(MANAGER, 'd1', { budget: '5 MB' })).rejects.toBeInstanceOf(BadRequestException);
    expect(db.customerLead.update).not.toHaveBeenCalled();
    expect(db.booking.update).not.toHaveBeenCalled();
  });

  it('a save that does not mention budget leaves it alone', async () => {
    const db = saveDb();
    const svc = make(db);
    (svc as any).detail = jest.fn().mockResolvedValue({ ok: true });
    await svc.update(MANAGER, 'd1', { nationality: 'France' });
    expect(db.customerLead.update).toHaveBeenCalledWith({ where: { id: 'lead1' }, data: { nationality: 'France' } });
  });
});

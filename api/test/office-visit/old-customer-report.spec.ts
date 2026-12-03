import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OfficeVisitService } from '../../src/office-visit/office-visit.service';
import { OfficeVisitController } from '../../src/office-visit/office-visit.controller';
import {
  OLD_CUSTOMER_PURPOSE_KEYS, isOldCustomerVisit, oldCustomerPatch, purchaseStatusOf, purchasedDealWhere,
  interestedOnly, purchasedUnitLabel, reportComplete, searchWords, toFollowUpRequired,
} from '../../src/office-visit/old-customer.rules';

/**
 * Office Visit - Old Customer report (requested 2026-12-03).
 *
 * A Walk-in Customer visit already asks New or Old. For an Old Customer it now records the unit they
 * bought, why they came (several purposes), a mandatory visit report, and whether a follow-up is
 * needed - with who and when. It reuses the visit's columns wherever the meaning is the same:
 * `bookingId` is the purchased unit, `note` the report, `nextAction`/`nextVisitDate` the follow-up.
 *
 * What these tests hold, against the acceptance criteria:
 *  1. Old Customer stays under Walk-in: the visit type token is untouched, New/Old is `customerKind`.
 *  2. New Customer behaviour is unchanged: its report still needs a Result; nothing of the old-customer
 *     report is stored on it.
 *  3-6. The section, the unit, several purposes, the report and the follow-up are stored as asked.
 *  7. The visit is filed under the purchased deal's customer, and only a deal the person may see,
 *     that was actually bought or reserved, can be linked.
 *  8. History is not broken: a unit already on a visit is not re-judged, the report's 16 columns
 *     stay 16, and switching a visit away from Old clears what the form no longer shows.
 */

// ── the rules ────────────────────────────────────────────────────────────────

const WON = new Set(['completed']);
const LOST = new Set(['cancelled']);
const ENTRY = ['old_customer', 'agency_appointment', 'agency_no_appointment', 'new_agency', 'online', 'direct_call'];

describe('which visits carry the Old Customer report', () => {
  it('Walk-in Customer AND Old Customer - nothing else', () => {
    expect(isOldCustomerVisit({ purpose: 'old_customer', customerKind: 'existing' })).toBe(true);
    expect(isOldCustomerVisit({ purpose: 'old_customer,payment_condo', customerKind: 'existing' })).toBe(true);
    expect(isOldCustomerVisit({ purpose: 'old_customer', customerKind: 'new' })).toBe(false);
    expect(isOldCustomerVisit({ purpose: 'old_customer', customerKind: null })).toBe(false);
    // an Old customer on a Direct Call or Online visit is not this report
    expect(isOldCustomerVisit({ purpose: 'direct_call', customerKind: 'existing' })).toBe(false);
    expect(isOldCustomerVisit({ purpose: 'online', customerKind: 'existing' })).toBe(false);
  });
});

describe('oldCustomerPatch - what is stored', () => {
  const old = { purpose: 'old_customer', customerKind: 'existing' };

  it('purposes: the list\'s own order, once each', () => {
    const r = oldCustomerPatch({ ...old, customerPurposes: ['sign_contract', 'make_payment', ' make_payment '], followUpRequired: false });
    expect(r.error).toBeNull();
    expect(r.patch.customerPurposes).toEqual(['make_payment', 'sign_contract']);
    expect(r.patch.customerPurposeOther).toBeNull();
  });

  it('NEGATIVE - an unknown purpose is refused by name, not dropped', () => {
    expect(oldCustomerPatch({ ...old, customerPurposes: ['make_payment', 'buy_condo'] }).error).toBe('Unknown purpose of visit: buy_condo');
  });

  it('"Other" needs its text, and keeps it; without "Other" the text is cleared', () => {
    expect(oldCustomerPatch({ ...old, customerPurposes: ['other'] }).error).toBe('Please describe the other purpose of the visit.');
    expect(oldCustomerPatch({ ...old, customerPurposes: ['other'], customerPurposeOther: '   ' }).error).toMatch(/describe the other purpose/);
    expect(oldCustomerPatch({ ...old, customerPurposes: ['other'], customerPurposeOther: ' Bank letter ' }).patch.customerPurposeOther).toBe('Bank letter');
    expect(oldCustomerPatch({ ...old, customerPurposes: ['inspection'], customerPurposeOther: 'left over' }).patch.customerPurposeOther).toBeNull();
    expect(oldCustomerPatch({ ...old, customerPurposes: ['other'], customerPurposeOther: 'x'.repeat(201) }).error).toMatch(/at most 200/);
  });

  it('No follow-up clears the follow-up, so the calendar shows no plan nobody has', () => {
    const r = oldCustomerPatch({ ...old, followUpRequired: 'no', nextAction: 'call', nextVisitDate: '2026-12-10', followUpResponsibleId: 'u2' });
    expect(r.error).toBeNull();
    expect(r.patch).toMatchObject({
      followUpRequired: false, followUpResponsibleId: null, nextAction: null, nextVisitDate: null, nextPlanStatus: null,
    });
  });

  it('Yes needs details, who and when - and says which are missing', () => {
    expect(oldCustomerPatch({ ...old, followUpRequired: true }).error)
      .toBe('A follow-up needs the follow-up details, who is responsible and the follow-up date.');
    expect(oldCustomerPatch({ ...old, followUpRequired: true, nextAction: 'Send contract', nextVisitDate: '2026-12-10' }).error)
      .toBe('A follow-up needs who is responsible.');
    const ok = oldCustomerPatch({ ...old, followUpRequired: true, nextAction: 'Send contract', nextVisitDate: '2026-12-10', followUpResponsibleId: 'u2' });
    expect(ok.error).toBeNull();
    expect(ok.patch).toMatchObject({ followUpRequired: true, followUpResponsibleId: 'u2' });
    // the details and date are the visit's own Next Plan - left exactly as sent
    expect(ok.patch).not.toHaveProperty('nextAction');
    expect(ok.patch).not.toHaveProperty('nextVisitDate');
  });

  it('never answered (a visit from before, another client) is left alone', () => {
    const r = oldCustomerPatch({ ...old, nextAction: 'call back' });
    expect(r.error).toBeNull();
    expect(r.patch.followUpRequired).toBeNull();
    expect(r.patch).not.toHaveProperty('nextAction');
  });

  it('any other visit: the four old-customer columns are cleared, the Next Plan is not touched', () => {
    for (const v of [{ purpose: 'old_customer', customerKind: 'new' }, { purpose: 'agency_appointment', customerKind: null }]) {
      const r = oldCustomerPatch({ ...v, customerPurposes: ['make_payment'], followUpRequired: false, nextAction: 'call' });
      expect(r.error).toBeNull();
      expect(r.patch).toEqual({ customerPurposes: [], customerPurposeOther: null, followUpRequired: null, followUpResponsibleId: null });
    }
  });

  it('yes / no arrive as words or booleans; anything else is "not answered"', () => {
    expect([true, 'true', 'yes'].map(toFollowUpRequired)).toEqual([true, true, true]);
    expect([false, 'false', 'no'].map(toFollowUpRequired)).toEqual([false, false, false]);
    expect([undefined, null, '', 'maybe'].map(toFollowUpRequired)).toEqual([null, null, null, null]);
  });
});

describe('report completeness (Pending / Completed)', () => {
  it('an old customer: a purpose and the Visit Report - no separate Result', () => {
    expect(reportComplete({ purpose: 'old_customer', customerKind: 'existing', customerPurposes: ['make_payment'], note: 'Paid 2nd installment' }, ENTRY)).toBe(true);
    expect(reportComplete({ purpose: 'old_customer', customerKind: 'existing', customerPurposes: ['make_payment'], note: '  ' }, ENTRY)).toBe(false);
    expect(reportComplete({ purpose: 'old_customer', customerKind: 'existing', customerPurposes: [], note: 'x' }, ENTRY)).toBe(false);
    // a visit from before the report, with the general purposes, still counts them
    expect(reportComplete({ purpose: 'old_customer,payment_condo', customerKind: 'existing', customerPurposes: [], note: 'x' }, ENTRY)).toBe(true);
  });

  it('CONTROL - every other visit is judged exactly as before: purpose + discussion + Result', () => {
    const v = { purpose: 'old_customer,buy_condo', customerKind: 'new', note: 'Talked price' };
    expect(reportComplete(v, ENTRY)).toBe(false);
    expect(reportComplete({ ...v, result: 'Will book' }, ENTRY)).toBe(true);
    // an old-customer purpose on a New Customer visit does not count
    expect(reportComplete({ purpose: 'old_customer', customerKind: 'new', customerPurposes: ['make_payment'], note: 'x', result: 'y' }, ENTRY)).toBe(false);
  });
});

describe('which deals are a unit the customer bought', () => {
  it('won stage or converted to a Sold Deal = purchased; Reservation = reserved', () => {
    expect(purchaseStatusOf({ status: 'completed' }, WON, LOST)).toBe('purchased');
    expect(purchaseStatusOf({ status: 'first_follow_up', soldAt: new Date() }, WON, LOST)).toBe('purchased');
    expect(purchaseStatusOf({ status: 'holding_reservation', subStatus: 'reservation' }, WON, LOST)).toBe('reserved');
    expect(purchaseStatusOf({ status: 'reserve' }, WON, LOST)).toBe('reserved'); // legacy key
  });

  it('NEGATIVE - Holding, an open deal and a cancelled one are not purchases', () => {
    expect(purchaseStatusOf({ status: 'holding_reservation', subStatus: 'holding' }, WON, LOST)).toBeNull();
    expect(purchaseStatusOf({ status: 'holding' }, WON, LOST)).toBeNull();
    expect(purchaseStatusOf({ status: 'open' }, WON, LOST)).toBeNull();
    // sold once, then cancelled: not a unit the customer owns
    expect(purchaseStatusOf({ status: 'cancelled', soldAt: new Date() }, WON, LOST)).toBeNull();
  });

  it('the WHERE clause says the same thing, and leaves deleted deals out', () => {
    const w = purchasedDealWhere(['completed'], ['cancelled']) as any;
    expect(w.deletedAt).toBeNull();
    expect(w.AND[0].OR).toEqual(expect.arrayContaining([
      { status: { in: ['completed'] } },
      { soldAt: { not: null } },
      { status: 'holding_reservation', subStatus: 'reservation' },
      { status: { in: ['reserve'] } },
    ]));
    expect(w.AND[1]).toEqual({ status: { notIn: ['cancelled'] } });
  });

  it('search words: a phone typed with dashes is also searched as digits', () => {
    expect(searchWords(' Harmonia  081-234-5678 ')).toEqual([
      { word: 'harmonia', digits: null },
      { word: '081-234-5678', digits: '0812345678' },
    ]);
    expect(searchWords('')).toEqual([]);
  });

  it('a unit reads "Project · Unit · Type", and says what is missing', () => {
    expect(purchasedUnitLabel({ projectName: 'Harmonia', unit: 'A-1203', propertyType: '1 Bedroom' })).toBe('Harmonia · Unit A-1203 · 1 Bedroom');
    expect(purchasedUnitLabel({})).toBe('Project not recorded · Unit not recorded');
  });

  it('a deal with no project shows the projects it was interested in, marked as such', () => {
    expect(purchasedUnitLabel({ interestedProjects: ['Love It'] })).toBe('Interested: Love It · Unit not recorded');
    expect(purchasedUnitLabel({ interestedProjects: [' Love It ', 'Harmonia', 'Love It', ''] }))
      .toBe('Interested: Love It, Harmonia · Unit not recorded');
    // the deal's own project always wins - an interest is never shown beside or instead of it
    expect(purchasedUnitLabel({ projectName: 'Harmonia', interestedProjects: ['Love It'], unit: 'A-1203' }))
      .toBe('Harmonia · Unit A-1203');
    expect(purchasedUnitLabel({ interestedProjects: [] })).toBe('Project not recorded · Unit not recorded');
    expect(interestedOnly(null)).toEqual([]);
  });
});

// ── the service ──────────────────────────────────────────────────────────────

type Deal = Record<string, any>;
const HARMONIA_DEAL: Deal = {
  id: 'd1', bookingNo: 'BK-0042', leadId: 'L9', customerName: 'Mr Old', customerPhone: '0811111111',
  projectId: 'p1', projectName: null, building: 'A', floor: '12', unit: 'A-1203', roomType: null,
  unitId: 'un1', unitIds: ['un1'], status: 'completed', subStatus: null, soldAt: new Date('2026-01-05'), deletedAt: null,
  closerId: null,
};

function harness(o: { deals?: Deal[]; visible?: boolean; visit?: Record<string, any> } = {}) {
  const deals = o.deals ?? [HARMONIA_DEAL];
  const created: any[] = [];
  const updated: any[] = [];
  const bookingWheres: any[] = [];
  const m: any = {
    dealStage: {
      findMany: jest.fn(async () => [
        { key: 'completed', isWon: true, isLost: false },
        { key: 'cancelled', isWon: false, isLost: true },
        { key: 'first_follow_up', isWon: false, isLost: false },
      ]),
    },
    booking: {
      findFirst: jest.fn(async ({ where }: any) => {
        const d = deals.find((x) => x.id === where.id && !x.deletedAt);
        if (!d) return null;
        if (where.OR && !o.visible) return null; // the visibility clause - this person is not on it
        return d;
      }),
      findMany: jest.fn(async ({ where }: any) => {
        bookingWheres.push(where);
        if (where?.id?.in) return deals.filter((d) => where.id.in.includes(d.id));
        return deals;
      }),
    },
    customerLead: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => null),
      update: jest.fn(async () => ({})),
    },
    officeVisit: {
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: any) => { created.push(data); return { id: 'v1', ...data }; }),
      update: jest.fn(async ({ data }: any) => { updated.push(data); return { ...o.visit, ...data }; }),
      findUnique: jest.fn(async () => o.visit ?? null),
      findMany: jest.fn(async () => []),
    },
    employee: { findFirst: jest.fn(async () => null) },
    agency: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
    user: { findMany: jest.fn(async () => [{ id: 'u2', name: 'Ploy' }]) },
    agencyStaff: { findMany: jest.fn(async () => []) },
    project: { findMany: jest.fn(async () => [{ id: 'p1', name: 'Harmonia' }]) },
    unit: { findMany: jest.fn(async () => [{ id: 'un1', project: 'Harmonia', room: 'A-1203', roomType: '1 Bedroom' }]) },
  };
  const svc = new OfficeVisitService(
    m,
    { emitChange: jest.fn() } as any,
    { log: jest.fn(async () => undefined) } as any,
    { addTimeline: jest.fn(async () => undefined) } as any,
    { createInAppFor: jest.fn(async () => undefined) } as any,
  );
  return { svc, m, created, updated, bookingWheres };
}

const MANAGER = { id: 'm1', role: 'manager' } as any;
const SALES = { id: 's1', role: 'sales' } as any;
const AGENCY = { id: 'a1', role: 'agency_user' } as any;
const OLD = { purpose: 'old_customer', customerKind: 'existing', customerName: 'Mr Old', saleIds: ['s1'] };

describe('create - an old customer\'s visit', () => {
  it('stores the unit, purposes, report and "No follow-up", and files the visit under the deal\'s customer', async () => {
    const { svc, created } = harness();
    const r: any = await svc.create('m1', {
      ...OLD, bookingId: 'd1', customerPurposes: ['sign_contract', 'make_payment'], note: 'Signed the SPA, paid 2nd installment',
      followUpRequired: false, nextAction: 'leftover', nextVisitDate: '2026-12-10',
    }, MANAGER);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      purpose: 'old_customer', customerKind: 'existing', // AC1 - still a Walk-in Customer visit
      bookingId: 'd1', leadId: 'L9', // AC7 - the unit, and its customer
      customerPurposes: ['make_payment', 'sign_contract'], customerPurposeOther: null,
      note: 'Signed the SPA, paid 2nd installment',
      followUpRequired: false, followUpResponsibleId: null, nextAction: null, nextVisitDate: null,
      status: 'completed', // a purpose + the report; no separate Result
    });
    // the report shows the unit the way the picker offered it
    expect(r.purchasedUnit).toMatchObject({ bookingNo: 'BK-0042', label: 'Harmonia · Unit A-1203 · 1 Bedroom', purchaseStatus: 'purchased' });
  });

  it('stores a Yes follow-up with who and when', async () => {
    const { svc, created } = harness();
    const r: any = await svc.create('m1', {
      ...OLD, customerPurposes: ['construction_progress'], note: 'Toured the site',
      followUpRequired: true, nextAction: 'Send progress photos', nextVisitDate: '2026-12-10', followUpResponsibleId: 'u2',
    }, MANAGER);
    expect(created[0]).toMatchObject({
      followUpRequired: true, followUpResponsibleId: 'u2', nextAction: 'Send progress photos', bookingId: null,
    });
    expect(created[0].nextVisitDate).toEqual(new Date('2026-12-10'));
    expect(r.followUpResponsibleName).toBe('Ploy');
  });

  it('NEGATIVE - a Yes follow-up with nothing in it is refused before anything is written', async () => {
    const { svc, m } = harness();
    await expect(svc.create('m1', { ...OLD, note: 'x', followUpRequired: true }, MANAGER)).rejects.toBeInstanceOf(BadRequestException);
    expect(m.officeVisit.create).not.toHaveBeenCalled();
  });

  it('NEGATIVE - a salesperson who cannot see the deal cannot link it', async () => {
    const { svc, m } = harness({ visible: false });
    await expect(svc.create('s1', { ...OLD, bookingId: 'd1', note: 'x' }, SALES)).rejects.toBeInstanceOf(ForbiddenException);
    expect(m.officeVisit.create).not.toHaveBeenCalled();
  });

  it('CONTROL - the same salesperson on the deal can', async () => {
    const { svc, created } = harness({ visible: true });
    await svc.create('s1', { ...OLD, bookingId: 'd1', note: 'x' }, SALES);
    expect(created[0].bookingId).toBe('d1');
  });

  it('NEGATIVE - an agency account cannot link a deal at all', async () => {
    const { svc } = harness({ visible: true });
    await expect(svc.create('a1', { ...OLD, bookingId: 'd1', note: 'x' }, AGENCY)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('NEGATIVE - a deal that was never bought is not a purchased unit', async () => {
    const { svc, m } = harness({ deals: [{ ...HARMONIA_DEAL, status: 'first_follow_up', soldAt: null }] });
    await expect(svc.create('m1', { ...OLD, bookingId: 'd1', note: 'x' }, MANAGER)).rejects.toThrow(/not a purchased or reserved unit/);
    expect(m.officeVisit.create).not.toHaveBeenCalled();
  });
});

describe('create - a New Customer visit is unchanged', () => {
  it('nothing of the old-customer report is stored, and Result is still needed to complete', async () => {
    const { svc, created } = harness();
    await svc.create('m1', {
      purpose: 'old_customer,buy_condo', customerKind: 'new', customerName: 'Ms New', note: 'Price list',
      customerPurposes: ['make_payment'], followUpRequired: false, followUpResponsibleId: 'u2',
      nextAction: 'Call back', nextVisitDate: '2026-12-11',
    }, MANAGER);
    expect(created[0]).toMatchObject({
      customerPurposes: [], customerPurposeOther: null, followUpRequired: null, followUpResponsibleId: null,
      // the ordinary Next Plan is kept - "No follow-up" means nothing on a New Customer visit
      nextAction: 'Call back', status: 'checked_in',
    });
    expect(created[0].nextVisitDate).toEqual(new Date('2026-12-11'));
  });

  it('CONTROL - with a Result it completes, exactly as before', async () => {
    const { svc, created } = harness();
    await svc.create('m1', { purpose: 'old_customer,buy_condo', customerKind: 'new', customerName: 'Ms New', note: 'Price list', result: 'Will book' }, MANAGER);
    expect(created[0].status).toBe('completed');
  });
});

describe('update', () => {
  const STORED = {
    id: 'v1', visitNo: 'OV-1', purpose: 'old_customer', customerKind: 'existing', createdById: 'm1', saleId: 's1', saleIds: ['s1'],
    bookingId: 'd1', leadId: 'L9', note: 'Report', result: null, customerPurposes: ['make_payment'], customerPurposeOther: null,
    followUpRequired: true, followUpResponsibleId: 'u2', nextAction: 'Send receipt', nextVisitDate: new Date('2026-12-10'),
    nextPlanStatus: 'planned', deletedAt: null, visitType: null,
  };

  it('"No follow-up" on an edit really clears the date (null reaches the database)', async () => {
    const { svc, updated } = harness({ visit: STORED });
    await svc.update('v1', 'm1', 'manager', { followUpRequired: false }, MANAGER);
    expect(updated[0]).toMatchObject({ followUpRequired: false, followUpResponsibleId: null, nextAction: null, nextPlanStatus: null });
    expect(updated[0].nextVisitDate).toBeNull();
  });

  it('switching the visit to New Customer clears the old-customer report it no longer shows', async () => {
    const { svc, updated } = harness({ visit: STORED });
    await svc.update('v1', 'm1', 'manager', { customerKind: 'new', bookingId: null }, MANAGER);
    expect(updated[0]).toMatchObject({ customerPurposes: [], followUpRequired: null, followUpResponsibleId: null, bookingId: null });
  });

  it('a unit already on the visit is not re-judged, so the rest of the report can still be corrected', async () => {
    const { svc, m, updated } = harness({ visit: STORED, visible: false });
    await svc.update('v1', 's1', 'sales', { bookingId: 'd1', note: 'Corrected report' }, SALES);
    expect(m.booking.findFirst).not.toHaveBeenCalled();
    expect(updated[0].note).toBe('Corrected report');
  });

  it('NEGATIVE - a NEW unit on an edit is checked like on create', async () => {
    const { svc, m } = harness({ visit: { ...STORED, bookingId: null }, visible: false });
    await expect(svc.update('v1', 's1', 'sales', { bookingId: 'd1' }, SALES)).rejects.toBeInstanceOf(ForbiddenException);
    expect(m.officeVisit.update).not.toHaveBeenCalled();
  });

  it('NEGATIVE - an edit cannot store a purpose that is not on the list', async () => {
    const { svc, m } = harness({ visit: STORED });
    await expect(svc.update('v1', 'm1', 'manager', { customerPurposes: ['free text'] }, MANAGER)).rejects.toThrow(/Unknown purpose of visit/);
    expect(m.officeVisit.update).not.toHaveBeenCalled();
  });
});

describe('purchased units - the searchable dropdown', () => {
  it('a manager sees every purchased unit; a salesperson only deals they are on', async () => {
    const a = harness();
    await a.svc.purchasedUnits(MANAGER, 'harmonia');
    const managerWhere = JSON.stringify(a.bookingWheres[0]);
    expect(managerWhere).not.toContain('"saleId":"m1"');

    const b = harness();
    await b.svc.purchasedUnits(SALES, 'harmonia');
    const salesWhere = JSON.stringify(b.bookingWheres[0]);
    expect(salesWhere).toContain('"saleId":"s1"');
    expect(salesWhere).toContain('"closerId":"s1"');
  });

  it('NEGATIVE - agency accounts get nothing', async () => {
    const { svc } = harness();
    await expect(svc.purchasedUnits(AGENCY, 'x')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('every word must match: name, phone, project or unit - each one is an AND', async () => {
    const { svc, bookingWheres } = harness();
    await svc.purchasedUnits(MANAGER, 'Harmonia A-1203');
    const where = bookingWheres[0];
    // the purchased-deal rule, then one OR per word
    expect(where.AND).toHaveLength(3);
    const firstWord = JSON.stringify(where.AND[1].OR);
    expect(firstWord).toContain('"customerName"');
    expect(firstWord).toContain('"projectName"');
    expect(firstWord).toContain('"unit"');
    expect(firstWord).toContain('"projectId":{"in":["p1"]}'); // the project table's name, not only the typed one
  });

  it('with no search, the visit\'s own customer\'s units', async () => {
    const { svc, bookingWheres } = harness();
    await svc.purchasedUnits(MANAGER, '', 'L9');
    expect(bookingWheres[0].AND).toContainEqual({ leadId: 'L9' });
  });

  it('reads the project from the project table and the type from the linked unit', async () => {
    const { svc } = harness();
    const [u] = await svc.purchasedUnits(MANAGER, 'harmonia');
    expect(u).toMatchObject({
      bookingId: 'd1', bookingNo: 'BK-0042', customerName: 'Mr Old', projectName: 'Harmonia', unit: 'A-1203',
      propertyType: '1 Bedroom', purchaseStatus: 'purchased', purchaseStatusLabel: 'Purchased',
      label: 'Harmonia · Unit A-1203 · 1 Bedroom',
    });
    expect(u.interestedProjects).toEqual([]); // it has a project, so no interest is shown
  });

  it('a deal with no project and no unit offers its interested projects as a hint', async () => {
    const bare: Deal = {
      ...HARMONIA_DEAL, id: 'd2', bookingNo: 'BK-20261111-07', projectId: null, projectName: null,
      unit: null, building: null, floor: null, unitId: null, unitIds: [], interestedProjects: ['Love It', 'Harmonia'],
    };
    const { svc } = harness({ deals: [bare] });
    const [u] = await svc.purchasedUnits(MANAGER, 'mr old');
    expect(u).toMatchObject({
      bookingNo: 'BK-20261111-07', projectName: null, interestedProjects: ['Love It', 'Harmonia'],
      label: 'Interested: Love It, Harmonia · Unit not recorded', purchaseStatus: 'purchased',
    });
  });
});

describe('the report filters', () => {
  it('New / Old, purpose, and the purchased unit\'s project', async () => {
    const { svc, m } = harness({ deals: [HARMONIA_DEAL] });
    await svc.list('m1', 'manager', { customerKind: 'existing', customerPurpose: 'make_payment', project: 'Harmonia' });
    const where = m.officeVisit.findMany.mock.calls[0][0].where;
    expect(where.customerKind).toBe('existing');
    expect(where.customerPurposes).toEqual({ has: 'make_payment' });
    expect(where.bookingId).toEqual({ in: ['d1'] });
  });

  it('"Not answered" finds the walk-ins nobody marked New or Old', async () => {
    const { svc, m } = harness();
    await svc.list('m1', 'manager', { customerKind: 'blank' });
    expect(m.officeVisit.findMany.mock.calls[0][0].where.customerKind).toBeNull();
  });

  it('NEGATIVE - a value outside the lists is refused, not ignored', async () => {
    const { svc } = harness();
    await expect(svc.list('m1', 'manager', { customerKind: 'vip' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.list('m1', 'manager', { customerPurpose: 'buy_condo' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── wiring ───────────────────────────────────────────────────────────────────

describe('the route, the migration and the form', () => {
  const read = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', ...p), 'utf8');
  const web = (...p: string[]) => read('..', 'web', 'src', ...p);

  it('GET /office-visits/purchased-units is declared before :id, so it is not read as a visit id', () => {
    const proto = OfficeVisitController.prototype as any;
    expect(Reflect.getMetadata('path', proto.purchasedUnits)).toBe('purchased-units');
    const order = Object.getOwnPropertyNames(OfficeVisitController.prototype);
    expect(order.indexOf('purchasedUnits')).toBeLessThan(order.indexOf('findOne'));
  });

  it('create and update pass the whole signed-in user, so the deal rule knows who is asking', () => {
    const ctl = read('src', 'office-visit', 'office-visit.controller.ts');
    expect(ctl).toContain('return this.svc.create(user.id, dto, user);');
    expect(ctl).toContain('return this.svc.update(id, userId, role, dto, user);');
  });

  it('the four columns ship with their migration', () => {
    const schema = read('prisma', 'schema.prisma');
    const prisma = read('src', 'prisma', 'prisma.service.ts');
    for (const col of ['customer_purposes', 'customer_purpose_other', 'follow_up_required', 'follow_up_responsible_id']) {
      expect(schema).toContain(`@map("${col}")`);
      expect(prisma).toContain(`ADD COLUMN IF NOT EXISTS "${col}"`);
    }
    expect(prisma).toContain('await this.ensureOldCustomerVisitColumns();');
  });

  it('the page and the server have the same purposes, in the same order', () => {
    const api = web('api', 'officeVisits.ts');
    const block = api.slice(api.indexOf('export const OLD_CUSTOMER_PURPOSES'), api.indexOf('] as const;', api.indexOf('export const OLD_CUSTOMER_PURPOSES')));
    expect([...block.matchAll(/key: '(\w+)'/g)].map((x) => x[1])).toEqual([...OLD_CUSTOMER_PURPOSE_KEYS]);
  });

  it('the Visit Report placeholder is the one asked for', () => {
    expect(web('api', 'officeVisits.ts')).toContain(
      "\"Please describe the customer's visit, discussion, actions taken, payment details, \"\n"
      + "  + 'contract updates, construction progress, or follow-up requirements.'",
    );
  });

  it('the section shows only for Walk-in + Old Customer, and the form counts it as unsaved work', () => {
    const dialog = web('components', 'OfficeVisitDialog.tsx');
    expect(dialog).toContain("const isOld = entryType === 'old_customer' && customerKind === 'existing';");
    expect(dialog).toMatch(/\{isOld && \(\s*<OldCustomerVisitSection/);
    const snap = dialog.slice(dialog.indexOf('const formValue = {'), dialog.indexOf('const formSnap'));
    for (const f of ['purchasedUnit', 'customerPurposes', 'customerPurposeOther', 'followUp', 'followUpBy']) expect(snap).toContain(f);
    // the Visit Report is mandatory on save
    expect(dialog).toContain("if (!note.trim()) { setError('Please write the Visit Report / Details'); return; }");
  });

  it('CONTROL - a New Customer still gets the general Purpose, Discussion Topics and Next Plan boxes', () => {
    const dialog = web('components', 'OfficeVisitDialog.tsx');
    expect(dialog).toContain('{(!isOld || purposes.length > 0) && (');
    expect(dialog).toContain('{!isOld && <TextField label="Discussion Topics"');
    expect(dialog).toContain('{!isOld && (<>');
  });
});

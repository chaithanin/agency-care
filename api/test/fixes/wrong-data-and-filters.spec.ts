import { readFileSync } from 'fs';
import { join } from 'path';
import { appointmentKeys, keyOf, officeVisitKeys, planKeys, taskKeys } from '../../src/scheduling/sale-plan-keys.rules';
import { enteredBucketAt, loadHoldingExtras } from '../../src/deals/holding-extras';
import { holdingRow } from '../../src/deals/holding-bucket.rules';
import { FEED_RECORD_KINDS, customerRecordFacts, customerRecordLabel, customerRecordTab } from '../../src/home/feed.rules';
import { inRange, issuedAt } from '../../src/integrations/booking/booking-quotations.rules';

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

/**
 * The owner's list of 2026-12-05: places where the data was wrong, or where a click or a filter
 * did nothing. Each block is one of them.
 */

describe('Home feed: the Zoho / Meta import bookkeeping cards could not be opened', () => {
  const SERVICE = read('api', 'src', 'home', 'home.service.ts');

  it('"All" reads only the record kinds that are something somebody did', () => {
    expect(SERVICE).toContain('where: { kind: type ?? { in: [...FEED_RECORD_KINDS] }');
    expect(FEED_RECORD_KINDS).not.toContain('zoho_owner');
    expect(FEED_RECORD_KINDS).not.toContain('attribution');
    expect(FEED_RECORD_KINDS).toContain('conversation');
  });

  it('a customer record carries an id the detail dialog can open, and who wrote it', () => {
    expect(SERVICE).toContain('id: `cr-${r.id}`, type: r.kind,');
    expect(SERVICE).toContain('actor: writer?.name,');
    expect(SERVICE).toMatch(/cr: async \(\) => \{\s*const r = await this\.prisma\.customerRecord\.findUnique\(\{ where: \{ id \} \}\);/);
    // and comments on it reach the writer
    expect(SERVICE).toContain("case 'cr': {");
  });

  it('the dialog opens the right Customer 360 tab', () => {
    expect(customerRecordTab('conversation')).toBe('General Note');
    expect(customerRecordTab('zoho_owner')).toBe('Zoho');
    expect(customerRecordTab('sales_order')).toBe('Sales Order');
    expect(customerRecordTab('something_new')).toBe('Home');
    expect(customerRecordLabel('attribution')).toBe('Lead source');
    expect(customerRecordLabel('site_survey')).toBe('Site survey');
  });

  it('shows the readable fields of a record and leaves ids and objects out', () => {
    const facts = customerRecordFacts({ subject: 'Price list', callOutcome: 'Interested', ownerId: 'u1', nested: { a: 1 }, empty: '', paid: true });
    expect(facts).toEqual({ Subject: 'Price list', 'Call outcome': 'Interested', Paid: 'Yes' });
  });
});

describe('Home feed: one person\'s activity', () => {
  const SERVICE = read('api', 'src', 'home', 'home.service.ts');
  const PAGE = read('web', 'src', 'pages', 'HomePage.tsx');

  it('is filtered inside every source query, by the id that source keeps', () => {
    expect(SERVICE).toContain("...byUser('createdById')");          // customer records
    expect(SERVICE).toContain('{ assignedToId: who.employeeId }');    // tasks
    expect(SERVICE).toContain('visitPlan: { employeeId: who.employeeId }'); // visit reports
    expect(SERVICE).toContain("...byUser('saleId')");                 // bookings
    expect(SERVICE).toContain('{ saleIds: { has: who.userId } }');    // office visits
    expect(SERVICE).toContain("...byUser('userId')");                 // audit
    expect(SERVICE).toContain("...byEmp('employeeId')");             // check-ins (beside the viewer's sight, 2026-12-10)
    expect(SERVICE).toContain("...byUser('authorId')");               // announcements
    expect(SERVICE).toContain("if (!who && (!type || ['deposit'].includes(type)))");
  });

  it('the page has a person picker that sends it', () => {
    expect(PAGE).toContain("if (feedPerson) params.person = feedPerson.id;");
    expect(PAGE).toContain('label="Person"');
  });
});

describe('Sale Plan: Key Activity could not find customer, office visit, visit us, bring customer', () => {
  it('keys are one spelling', () => {
    expect(keyOf(' Visit Us ')).toBe('visit_us');
    expect(keyOf('visit-us')).toBe('visit_us');
    expect(keyOf(null)).toBe('');
  });

  it('a Visit Us / Bring Customer appointment is filed under that kind, and its meeting type too', () => {
    expect(appointmentKeys({ apptType: 'showroom', meetingType: 'orientation' })).toEqual(['visit_us', 'orientation']);
    expect(appointmentKeys({ apptType: 'bring_customer', meetingType: 'project_presentation' })).toEqual(['bring_customer', 'project_presentation']);
    expect(appointmentKeys({})).toEqual(['visit_us']);
  });

  it('a plan made from a template is that template first', () => {
    expect(planKeys({ workflowTemplate: 'bring_customer', actionType: 'visit' })).toEqual(['bring_customer', 'visit']);
    expect(planKeys({ workflowTemplate: 'visit_us', actionType: 'Visit' })).toEqual(['visit_us', 'visit']);
    expect(planKeys({ actionType: 'Call' })).toEqual(['call']);
    expect(planKeys({})).toEqual(['visit']);
  });

  it('an office visit is an agency visiting us, or a customer', () => {
    expect(officeVisitKeys({ purpose: 'agency_no_appointment,orientation' }, 'agency')).toEqual(['office_visit', 'visit_us']);
    expect(officeVisitKeys({ purpose: 'agency_appointment' }, 'agency')).toEqual(['office_visit', 'visit_us', 'bring_customer']);
    expect(officeVisitKeys({ purpose: 'old_customer' }, 'customer')).toEqual(['office_visit', 'customer']);
    expect(taskKeys({ tag: 'Customer' })).toEqual(['customer']);
    expect(taskKeys({})).toEqual(['task']);
  });

  it('the server sends every key and now includes office visits', () => {
    const S = read('api', 'src', 'scheduling', 'scheduling.service.ts');
    expect(S).toContain('this.prisma.officeVisit.findMany({');
    expect(S).toContain("id: `ov-${o.id}`");
    expect(S.match(/keyActivity: keys\[0\], keys,/g) ?? []).toHaveLength(4);
  });

  it('the page filters on every key, offers real statuses, select-all, a search, and hides empty rows', () => {
    const P = read('web', 'src', 'pages', 'SalePlanView.tsx');
    expect(P).toContain('(a.keys ?? [a.keyActivity]).some((x) => k.has(x))');
    expect(P).not.toContain("'pending_approval', 'pending_checkin'");
    expect(P).toContain("primary={all ? 'Unselect all' : 'Select all'}");
    expect(P).toContain('placeholder="Search agency, customer, person, topic…"');
    expect(P).toContain('(!narrowing || matchedStaff.has(s.id))');
    // an office visit opens on its own page, fetched by id
    expect(P).toContain("id.startsWith('ov-') ? navigate(`/office-visits?open=${encodeURIComponent(id.slice(3))}`)");
    expect(P).not.toContain('onClick={() => setDetailId(a.id)}');
  });
});

describe('Office Visits table: Date, Customer, Sales and Type looked blank', () => {
  it('cells are top-aligned and the text columns have a real width', () => {
    const P = read('web', 'src', 'pages', 'OfficeVisitsPage.tsx');
    expect(P).toContain("sx={{ minWidth: 2100, '& td': { verticalAlign: 'top' } }}");
    expect(P).toContain('<TableCell sx={{ minWidth: 300 }}>Discussion Topics / Visit Report</TableCell>');
    expect(P).toContain('userId={r.saleIds?.length ? r.saleIds[i] : r.saleId}');
  });
});

describe('Holding / Reservation: wrong and stale data', () => {
  const base = {
    id: 'd1', status: 'holding_reservation', subStatus: 'holding', saleId: 'u1', closerId: null,
    stageChangedAt: new Date('2026-12-04T03:00:00Z'), createdAt: new Date('2026-07-01T03:00:00Z'),
  };
  const names = { user: new Map([['u1', 'Taisa']]), agency: new Map<string, string>() };

  it('a deal whose rooms were picked shows the project, room, type and list price', () => {
    const row = holdingRow({ ...base, projectId: 'p1', unitIds: ['un1'] }, {
      ...names,
      project: new Map([['p1', 'Love It']]),
      unit: new Map([['un1', { project: 'LOVE IT', room: 'A1203', roomType: 'Studio', status: 'reserved', price: 2_500_000 }]]),
    })!;
    expect(row.project).toBe('Love It');
    expect(row.room).toBe('A1203');
    expect(row.roomType).toBe('Studio');
    expect(row.value).toBe(2_500_000);
    expect(row.valueIsListPrice).toBe(true);
    expect(row.roomsGone).toEqual([]);
  });

  it('the deal\'s own text and price still win', () => {
    const row = holdingRow({ ...base, projectName: 'Harmonia', unit: 'B102', roomType: '1 bed', sellingPrice: 3_000_000, discount: 20_000, unitIds: ['un1'] }, {
      ...names, unit: new Map([['un1', { project: 'X', room: 'Z9', roomType: 'Y', status: 'available', price: 1 }]]),
    })!;
    expect([row.project, row.room, row.roomType, row.value, row.valueIsListPrice]).toEqual(['Harmonia', 'B102', '1 bed', 2_980_000, false]);
  });

  it('a room already sold or booked is flagged', () => {
    const row = holdingRow({ ...base, unitIds: ['un1'] }, {
      ...names, unit: new Map([['un1', { project: 'X', room: 'C818', roomType: null, status: 'sold', price: null }]]),
    })!;
    expect(row.roomsGone).toEqual(['C818']);
  });

  it('"on hold since" is the way into the bucket, from the stage history', () => {
    const h = (oldStage: string | null, newStage: string, at: string) => ({ oldStage, newStage, changedAt: new Date(at) });
    // newest first: holding -> reservation inside the bucket, entered from 3rd follow-up
    expect(enteredBucketAt([
      h('holding_reservation', 'holding_reservation', '2026-11-20T00:00:00Z'),
      h('third_follow_up', 'holding_reservation', '2026-11-01T00:00:00Z'),
      h('open', 'third_follow_up', '2026-10-01T00:00:00Z'),
    ])?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    // left the bucket last: no answer, the row keeps its stamp
    expect(enteredBucketAt([h('holding_reservation', 'cancelled', '2026-11-20T00:00:00Z')])).toBeNull();
    const row = holdingRow(base, { ...names, enteredAt: new Map([['d1', new Date('2026-11-01T00:00:00Z')]]) })!;
    expect(row.since).toBe('2026-11-01T00:00:00.000Z');
  });

  it('the extras load fails soft and maps the unit price', async () => {
    const db: any = {
      project: { findMany: async () => { throw new Error('down'); } },
      unit: { findMany: async () => [{ id: 'un1', project: 'P', room: 'R', roomType: null, status: 'sold', priceTC: null, priceFQ: 5, priceTQ: 9 }] },
      leadStatusHistory: { findMany: async () => [] },
    };
    const x = await loadHoldingExtras(db, [{ id: 'd1', projectId: 'p1', unitIds: ['un1'] }]);
    expect(x.project.size).toBe(0);
    expect(x.unit.get('un1')?.price).toBe(5);
  });

  it('both reports load them, and the lead sync no longer pulls finished deals back in', () => {
    expect(read('api', 'src', 'crm360', 'crm360.service.ts')).toContain('const hrExtras = await loadHoldingExtras(this.prisma as never, hrDeals);');
    expect(read('api', 'src', 'report', 'report.service.ts')).toContain('...(await loadHoldingExtras(this.prisma as never, deals)),');
    const L = read('api', 'src', 'customer-lead', 'customer-lead.service.ts');
    expect(L).toContain('AND: [{ status: { notIn: finished } }],');
    expect(L).toContain('where: { OR: [{ isWon: true }, { isLost: true }] }, select: { key: true },');
  });
});

describe('Quotations from Booking: a row without the documented time field vanished', () => {
  it('reads createdAt, then created_at, then the quotation date', () => {
    expect(issuedAt({ createdAt: '2026-12-05T03:00:00Z' })?.toISOString()).toBe('2026-12-05T03:00:00.000Z');
    expect(issuedAt({ created_at: '2026-12-05T04:00:00Z' })?.toISOString()).toBe('2026-12-05T04:00:00.000Z');
    expect(issuedAt({ createdAt: '', date: '2026-12-05' })?.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    expect(issuedAt({})).toBeNull();
    const rows = [{ createdAt: undefined as unknown as string, created_at: '2026-12-05T04:00:00Z' }];
    expect(inRange(rows as never, new Date('2026-12-04T17:00:00Z'), new Date('2026-12-05T17:00:00Z'))).toHaveLength(1);
  });
});

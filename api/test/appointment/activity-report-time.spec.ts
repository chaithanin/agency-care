import 'reflect-metadata';
import { AppointmentController } from '../../src/appointment/appointment.controller';
// The report's column set lives in the web bundle; the api spec reads it directly so the two
// halves of one report cannot drift (same arrangement as api/test/deals/budget-bands-web.spec.ts).
import { activityReportColumns } from '../../../web/src/utils/saleReports';

/**
 * #activity-report-time — the three things the owner wrote on a printed Management Activity Report
 * on 2026-10-30: "+ ADD Time", "+ fix wrong category", "* ONLINE customer".
 *
 * This file covers the two that are about what the report PRINTS. (The category correction is a
 * rule, not a column, and is tested in api/test/visit/fix-wrong-category.spec.ts.)
 *
 * Time is two columns, deliberately:
 *   · "Time" is the scheduled time — new, because `plan_date` is a DATE and a plan carried no time
 *     of day at all, so the printed sheet could not say when anything was meant to happen;
 *   · "Actual" is when it really happened — a check-in window for a visit, a single stamp for a
 *     call or text. Collapsing the two would hide the gap between them, which is the fact a
 *     management report exists to show.
 *
 * Customer Type needed no new data at all. Every plan already carried "Online Customer" /
 * "Agency with Online Customer" / …; the report was simply dropping the field.
 *
 * Both the endpoint and the column set are driven for real — the endpoint with a mocked Prisma,
 * the columns by calling their own `get()`. A test that searched either file for the right words
 * would pass against a report that prints nothing.
 */

function makeDb(plans: any[] = []) {
  return {
    visitPlan: { findMany: jest.fn().mockResolvedValue(plans) },
    appointment: { findMany: jest.fn(), count: jest.fn() },
  } as any;
}
const ctrl = (db: any) => new AppointmentController(db, {} as any, {} as any, {} as any);
const run = (db: any, role = 'manager') =>
  (ctrl(db) as any).reportExport('user-self', role, '2026-10-01', '2026-10-31');

const plan = (o: any = {}) => ({
  id: 'vp-1', planDate: new Date('2026-10-27T00:00:00.000Z'), workflowTemplate: 'call_appointment',
  status: 'done', note: 'Follow up last customer', customerType: 'Online Customer', planTime: '09:30',
  employee: { id: 'e1', name: 'Aleksei', user: { id: 'u1', name: 'Aleksei' } },
  agency: { id: 'a1', name: 'Seaboard Properties Co., Ltd.', code: 'C000715' },
  report: null, checkin: null, communicationAt: null, ...o,
});

describe('the export carries the time and the customer type', () => {
  it('reads the check-in and its check-out — a visit has a window, not a moment', async () => {
    const db = makeDb();
    await run(db);
    expect(db.visitPlan.findMany.mock.calls[0][0].include.checkin.select)
      .toEqual(expect.objectContaining({ checkinAt: true, checkOutAt: true }));
  });

  it('a Visit Agency row takes its actual time from the check-in', async () => {
    const db = makeDb([plan({
      workflowTemplate: 'routine_visit',
      checkin: { checkinAt: new Date('2026-10-27T03:05:00.000Z'), checkOutAt: new Date('2026-10-27T04:20:00.000Z') },
    })]);
    const { rows } = await run(db);
    expect(rows[0].actualFrom).toEqual(new Date('2026-10-27T03:05:00.000Z'));
    expect(rows[0].actualTo).toEqual(new Date('2026-10-27T04:20:00.000Z'));
  });

  it('a Call / Text row takes it from the communication stamp — it has no check-in', async () => {
    const db = makeDb([plan({ communicationAt: new Date('2026-10-27T07:12:00.000Z') })]);
    const { rows } = await run(db);
    expect(rows[0].actualFrom).toEqual(new Date('2026-10-27T07:12:00.000Z'));
    expect(rows[0].actualTo).toBeNull();
  });

  it('an activity nobody recorded a time for reports null, not a stand-in', async () => {
    // The report's created_at and the row's updated_at both exist and both mean something else.
    const { rows } = await run(makeDb([plan()]));
    expect(rows[0].actualFrom).toBeNull();
    expect(rows[0].planTime).toBe('09:30');
  });

  it('carries the scheduled time and the customer type through', async () => {
    const { rows } = await run(makeDb([plan()]));
    expect(rows[0].planTime).toBe('09:30');
    expect(rows[0].customerType).toBe('Online Customer');
  });

  it('a plan from before these columns existed reports null rather than failing', async () => {
    const { rows } = await run(makeDb([plan({ planTime: undefined, customerType: undefined })]));
    expect(rows[0].planTime).toBeNull();
    expect(rows[0].customerType).toBeNull();
  });
});

describe('the printed columns', () => {
  const cell = (label: string, row: any) => {
    const c = activityReportColumns().find((x) => x.label === label);
    if (!c) throw new Error(`the report has no "${label}" column`);
    return String(c.get(row, 0));
  };
  // Fixed offsets so the expected strings do not move with the machine's timezone.
  const at = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date(2026, 9, 27, h, m, 0);
    return d.toISOString();
  };

  it('Time prints the scheduled time, and a dash when there is none', () => {
    expect(cell('Time', { planTime: '09:30' })).toBe('09:30');
    expect(cell('Time', { planTime: null })).toBe('—');
  });

  it('Actual prints a window when the visit was checked out of', () => {
    expect(cell('Actual', { actualFrom: at('10:05'), actualTo: at('11:20') })).toBe('10:05 – 11:20');
  });

  it('and a single time for a call, or a visit still open', () => {
    expect(cell('Actual', { actualFrom: at('14:07'), actualTo: null })).toBe('14:07');
    // same minute in and out is one time, not "09:00 – 09:00"
    expect(cell('Actual', { actualFrom: at('09:00'), actualTo: at('09:00') })).toBe('09:00');
  });

  it('and a dash — never a borrowed timestamp — when nothing was recorded', () => {
    expect(cell('Actual', { actualFrom: null, actualTo: null })).toBe('—');
    expect(cell('Actual', { actualFrom: 'not a date', actualTo: null })).toBe('—');
  });

  it('Customer Type prints what the plan already held', () => {
    expect(cell('Customer Type', { customerType: 'Online Customer' })).toBe('Online Customer');
    expect(cell('Customer Type', { customerType: 'Agency with Online Customer' })).toBe('Agency with Online Customer');
    expect(cell('Customer Type', { customerType: null })).toBe('—');
  });

  // Moved 2026-12-08: the Category is the type of report, in the owner's words, Call and Text apart.
  it('Category is the type of report', () => {
    expect(cell('Category', { workflowTemplate: 'routine_visit' })).toBe('We Visit the Agency Office');
    expect(cell('Category', { workflowTemplate: 'call_appointment' })).toBe('Call / Text'); // nobody said which
    expect(cell('Category', { workflowTemplate: 'call_appointment', communicationType: 'text' })).toBe('Text Agency');
    expect(cell('Category', { workflowTemplate: 'old_customer' })).toBe('Old Customer');
    expect(cell('Category', { workflowTemplate: null })).toBe('—');
  });

  it('the short time columns do not wrap — "10:05 – 11:20" split over two lines is unreadable', () => {
    const cols = activityReportColumns();
    expect(cols.find((c) => c.label === 'Time')?.nowrap).toBe(true);
    expect(cols.find((c) => c.label === 'Actual')?.nowrap).toBe(true);
  });

  it('the new columns are additions — every column the report had is still there', () => {
    const labels = activityReportColumns().map((c) => c.label);
    for (const had of ['Date', 'Salesperson', 'Agency', 'Category', 'Plan Note', 'Discussion',
      'Result / Next Action', 'Issue', 'Next Action', 'Due', 'Status']) {
      expect(labels).toContain(had);
    }
    expect(labels).toEqual(expect.arrayContaining(['Time', 'Actual', 'Customer Type']));
  });
});

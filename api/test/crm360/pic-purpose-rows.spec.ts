import * as fs from 'fs';
import * as path from 'path';
import { Crm360Service } from '../../src/crm360/crm360.service';
import { TAG } from '../../src/crm360/drill.rules';
import { agentOf, sortActivityRows, visitTimeLabel } from '../../src/crm360/activity-rows';

/**
 * CRM 360° PIC · PURPOSE tables: agency, agent and time on every line (owner, 2026-11-30).
 *
 * The owner marked the gap between PURPOSE and QTY on the CRM 360° page and wrote that the agency
 * name, the agent and the time were missing, and that every activity should show the agency and the
 * time. The rows were AGGREGATES — one line per PIC + purpose (+ brought-customer), QTY = completed /
 * total — so a line standing for three visits had three agencies and three times and could not show
 * any of them honestly.
 *
 * The rows are now one per visit. These tests prove:
 *  - each lane's rows are EXACTLY the visits its card counter counts (same ids as the drill tag the
 *    counter is tagged with, nothing dropped, nothing twice), so the counters still add up;
 *  - the agency, the agent (picked agent, else the appointment's contact — never the visitor name,
 *    never on a direct visit) and the Bangkok time are on each row;
 *  - the negative cases: no agent is invented, a direct customer's appointment contact is not an
 *    agent, and an aggregate row (count > 1) no longer exists.
 */
const ADMIN = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;
// 2026-11-30 07:30Z = 14:30 in Bangkok
const at = (h: number, m = 0, day = 30) => new Date(Date.UTC(2026, 10, day, h, m));

const base = {
  saleId: 'u9', saleIds: [] as string[], customerKind: null, broughtCustomer: null, status: 'completed',
  interestedProjects: [], interestedQuota: null, onlineChannel: null, newAgencyName: null, appointmentId: null,
  meetingMode: 'marina_office', location: null, leadId: null, agencyStaffId: null,
};
const VISITS = [
  // agency, with appointment, agent picked on the visit, brought a customer, two PICs
  { ...base, id: 'a1', agencyId: 'ag1', saleIds: ['u9', 'u8'], purpose: 'agency_appointment,meet_management', customerName: 'Buyer One', broughtCustomer: 'yes', customerKind: 'new', agencyStaffId: 'st1', appointmentId: 'ap1', visitAt: at(7, 30) },
  // agency, with appointment, no agent picked → the appointment's contact person
  { ...base, id: 'a2', agencyId: 'ag1', purpose: 'agency_appointment,meet_management', customerName: 'Iurii', broughtCustomer: 'no', appointmentId: 'ap2', visitAt: at(3, 5), status: 'checked_in' },
  // agency, without appointment, nothing recorded about the agent → no agent (the visitor name is NOT used)
  { ...base, id: 'a3', agencyId: 'ag2', purpose: 'agency_no_appointment,orientation', customerName: 'Walk-in Visitor', visitAt: at(9) },
  // agency, without appointment, same PIC + purpose as a3 — used to be folded into one QTY 2 line
  { ...base, id: 'a4', agencyId: 'ag2', purpose: 'agency_no_appointment,orientation', customerName: 'Other Visitor', visitAt: at(2) },
  // online customer with an appointment that has a contact person — a direct visit has no agent
  { ...base, id: 'd1', agencyId: null, purpose: 'online,buy_condo', onlineChannel: 'facebook', customerName: 'Online Customer', appointmentId: 'ap3', meetingMode: 'online_meeting', visitAt: at(4, 15) },
  // call, walk-in
  { ...base, id: 'd2', agencyId: null, purpose: 'direct_call,buy_condo', customerName: 'Caller', visitAt: at(5) },
  { ...base, id: 'd3', agencyId: null, purpose: 'old_customer,payment_condo', customerName: 'Walker', customerKind: 'existing', visitAt: at(6) },
  { ...base, id: 'd4', agencyId: null, purpose: 'old_customer,payment_condo', customerName: 'Walker Two', customerKind: 'new', visitAt: at(1) },
  // a new agency — its own table, with its time
  { ...base, id: 'n1', agencyId: null, purpose: 'new_agency,orientation', customerName: 'Prospect', newAgencyName: 'Fresh Realty', visitAt: at(8, 45), status: 'checked_in' },
];

function db(over: Record<string, unknown> = {}) {
  const m = {
    officeVisit: { findMany: jest.fn().mockResolvedValue(VISITS) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed', isWon: true, isLost: false }]) },
    agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag1', name: 'IURII Realty' }, { id: 'ag2', name: 'Sea Homes' }]) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u9', name: 'Taisa' }, { id: 'u8', name: 'Mark' }]) },
    agencyStaff: { findMany: jest.fn().mockResolvedValue([{ id: 'st1', name: 'Agent Picked' }]) },
    appointment: { findMany: jest.fn().mockResolvedValue([{ id: 'ap2', contactPerson: 'Contact From Appt' }]) },
    ...over,
  };
  return m;
}

const run = async (f: Record<string, string> = { dateFrom: '2026-11-30', dateTo: '2026-11-30' }, mock = db()) =>
  ({ out: (await new Crm360Service(mock as never).daily(ADMIN, f as never)) as any, mock });

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const tagIds = (out: any, tag: string) => (out.drill.tags[tag] ?? []).map((i: number) => out.drill.visits[i].id).sort();

describe('the per-row listing covers exactly what the card counters count', () => {
  it('agency lanes: rows = the With / Without Appointment counters, visit for visit', async () => {
    const { out } = await run();
    for (const lane of ['with', 'without'] as const) {
      const rows = out.agencyBranch.picPurpose[lane];
      expect(rows).toHaveLength(out.agencyBranch.appt[lane]);
      expect(ids(rows)).toEqual(tagIds(out, TAG.apptLane(lane)));
      const b = out.agencyBranch.brought[lane];
      expect(rows).toHaveLength(b.yes + b.no + b.blank);
    }
    expect(out.agencyBranch.appt).toEqual({ with: 2, without: 2 }); // counters unchanged by the new rows
  });

  it('direct lanes: rows = the Online / Call / Walk-in counters, visit for visit', async () => {
    const { out } = await run();
    for (const lane of ['online', 'call', 'walkin'] as const) {
      const rows = out.customerBranch.picPurpose[lane];
      expect(rows).toHaveLength(out.visitorFlow.customers[lane]);
      expect(ids(rows)).toEqual(tagIds(out, TAG.directLane(lane)));
    }
  });

  it('every visitor is on exactly one row; the new agency only in its own table', async () => {
    const { out } = await run();
    const all = [
      ...out.agencyBranch.picPurpose.with, ...out.agencyBranch.picPurpose.without,
      ...out.customerBranch.picPurpose.online, ...out.customerBranch.picPurpose.call, ...out.customerBranch.picPurpose.walkin,
    ];
    expect(all).toHaveLength(out.kpis.totalVisitors);
    expect(new Set(all.map((r: any) => r.id)).size).toBe(all.length);
    expect(ids(all)).toEqual(tagIds(out, TAG.all));
    expect(all.map((r: any) => r.id)).not.toContain('n1');
    expect(ids(out.newAgencyBranch.picPurpose)).toEqual(tagIds(out, TAG.newAgency));
  });

  it('no aggregate row is left: two visits with the same PIC + purpose are two rows', async () => {
    const { out } = await run();
    const without = out.agencyBranch.picPurpose.without;
    expect(ids(without)).toEqual(['a3', 'a4']);
    for (const r of [...without, ...out.agencyBranch.picPurpose.with, ...out.customerBranch.picPurpose.walkin]) {
      expect(r.count).toBe(1);
      expect(r.visits).toHaveLength(1);
      expect(r.visits[0].id).toBe(r.id);
    }
  });
});

describe('agency, agent and time on every row', () => {
  it('agency rows: agency name, the agent, the Bangkok time, brought-customer and PICs', async () => {
    const { out } = await run();
    const a1 = out.agencyBranch.picPurpose.with.find((r: any) => r.id === 'a1');
    expect(a1).toMatchObject({ agency: 'IURII Realty', agent: 'Agent Picked', time: '14:30', customer: 'yes', pic: 'Taisa, Mark', purpose: 'Meet Management', status: 'completed' });
    const a2 = out.agencyBranch.picPurpose.with.find((r: any) => r.id === 'a2');
    expect(a2).toMatchObject({ agency: 'IURII Realty', agent: 'Contact From Appt', time: '10:05', customer: 'no', status: 'checked_in' });
  });

  it('no agent is invented: no picked agent and no appointment → null, never the visitor name', async () => {
    const { out } = await run();
    const a3 = out.agencyBranch.picPurpose.without.find((r: any) => r.id === 'a3');
    expect(a3.agent).toBeNull();
    expect(a3.agency).toBe('Sea Homes');
    expect(a3.customer).toBeNull(); // bring-customer not recorded stays blank
  });

  it('a direct visit has no agency and no agent — its appointment contact is not looked up', async () => {
    const { out, mock } = await run();
    const d1 = out.customerBranch.picPurpose.online[0];
    expect(d1).toMatchObject({ id: 'd1', agency: null, agent: null, customerName: 'Online Customer', time: '11:15' });
    // only the agency visit with no picked agent needs its appointment read
    expect(mock.appointment.findMany).toHaveBeenCalledTimes(1);
    expect(mock.appointment.findMany.mock.calls[0][0].where.id.in).toEqual(['ap2']);
    expect(mock.agencyStaff.findMany.mock.calls[0][0].where.id.in).toEqual(['st1']);
  });

  it('the new agency table carries its time too', async () => {
    const { out } = await run();
    expect(out.newAgencyBranch.picPurpose).toEqual([
      expect.objectContaining({ id: 'n1', agency: 'Fresh Realty', time: '15:45', status: 'checked_in', count: 1 }),
    ]);
  });

  it('a one-day report reads as an agenda: earliest first', async () => {
    const { out } = await run();
    expect(out.customerBranch.picPurpose.walkin.map((r: any) => r.time)).toEqual(['08:00', '13:00']);
    expect(out.agencyBranch.picPurpose.without.map((r: any) => r.id)).toEqual(['a4', 'a3']);
  });

  it('a range of several days puts the day in front of the time, latest first', async () => {
    const { out } = await run({ dateFrom: '2026-11-29', dateTo: '2026-11-30' });
    expect(out.customerBranch.picPurpose.walkin.map((r: any) => r.time)).toEqual(['30 Nov 13:00', '30 Nov 08:00']);
  });

  it('a failed agent lookup is reported as missing, not shown as "no agent" in silence', async () => {
    const { out } = await run(undefined, db({ agencyStaff: { findMany: jest.fn().mockRejectedValue(new Error('boom')) } }));
    expect(out.incomplete).toBe(true);
    expect(out.missing).toContain('the agents met');
    expect(out.agencyBranch.appt).toEqual({ with: 2, without: 2 }); // the counters still stand
  });
});

describe('the helpers', () => {
  it('time is Bangkok, 24-hour, across midnight UTC', () => {
    expect(visitTimeLabel(new Date('2026-11-30T17:05:00Z'), false)).toBe('00:05');
    expect(visitTimeLabel(new Date('2026-11-30T17:05:00Z'), true)).toBe('01 Dec 00:05');
    expect(visitTimeLabel(new Date('nope'), false)).toBe('—');
  });

  it('agentOf: picked agent, then the appointment contact; blanks are nothing; direct is never an agent', () => {
    const staff = new Map([['s', '  Ann ']]);
    const appt = new Map<string, string | null>([['p', 'Bob'], ['blank', '  ']]);
    expect(agentOf({ agencyId: 'x', agencyStaffId: 's', appointmentId: 'p' }, staff, appt)).toBe('Ann');
    expect(agentOf({ agencyId: 'x', agencyStaffId: 'gone', appointmentId: 'p' }, staff, appt)).toBe('Bob');
    expect(agentOf({ agencyId: 'x', appointmentId: 'blank' }, staff, appt)).toBeNull();
    expect(agentOf({ agencyId: null, agencyStaffId: 's', appointmentId: 'p' }, staff, appt)).toBeNull();
  });

  it('sort is stable by id on ties', () => {
    const t = new Date('2026-11-30T01:00:00Z');
    expect(sortActivityRows([{ id: 'b', at: t }, { id: 'a', at: t }], false).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('the page shows them', () => {
  const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'Crm360FlowPage.tsx'), 'utf8');

  it('one shared activity table, with AGENCY, AGENT and TIME columns on the agency side', () => {
    expect(PAGE).toMatch(/function ActivityTable\(/);
    for (const h of ["'PIC'", "'AGENCY'", "'AGENT'", "'TIME'", "'BRING CUSTOMER'", "'PURPOSE'", "'STATUS'", "'CUSTOMER'", "'NEW AGENCY'"]) {
      expect(PAGE).toContain(h);
    }
    // every PIC · PURPOSE table on the page goes through it — agency lanes, direct lanes, new agency
    expect((PAGE.match(/<ActivityTable\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('the aggregate QTY column and its "done / total" cell are gone', () => {
    expect(PAGE).not.toMatch(/>QTY</);
    expect(PAGE).not.toMatch(/\{qtyDone\(r\.visits\)\}\/\{r\.count\}/);
  });

  it('long text truncates with a tooltip, and the table scrolls sideways inside its card', () => {
    const table = PAGE.slice(PAGE.indexOf('function ActivityTable('), PAGE.indexOf('function ActivityTable(') + 6000);
    expect(table).toMatch(/textOverflow: 'ellipsis'/);
    expect(table).toMatch(/<Tooltip title=/);
    expect(table).toMatch(/overflowX: 'auto'/);
  });
});

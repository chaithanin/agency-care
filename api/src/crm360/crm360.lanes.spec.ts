import { directLaneOf, meetingModeOf, withAppointment } from './crm360.lanes';
import { Crm360Service } from './crm360.service';

const v = (over: Record<string, unknown> = {}) => ({
  agencyId: null as string | null, purpose: 'old_customer,buy_condo', onlineChannel: null as string | null,
  appointmentId: null as string | null, meetingMode: null as string | null, location: 'office', ...over,
});

describe('which Direct lane a visit is in', () => {
  it('Online, Call and Walk-in by entry type', () => {
    expect(directLaneOf(v({ purpose: 'online,buy_condo', onlineChannel: 'facebook' }))).toBe('online');
    expect(directLaneOf(v({ purpose: 'direct_call,buy_condo' }))).toBe('call');
    expect(directLaneOf(v({ purpose: 'old_customer' }))).toBe('walkin');
    expect(directLaneOf(v({ purpose: 'walk_in' }))).toBe('walkin'); // legacy token
  });

  it('an old online visit with channel "Direct Call" is read as Call — without rewriting it', () => {
    expect(directLaneOf(v({ purpose: 'online', onlineChannel: 'direct_call' }))).toBe('call');
  });
});

describe('with or without an appointment', () => {
  it('a visit that came from an appointment is "with", on either branch', () => {
    expect(withAppointment(v({ purpose: 'online', appointmentId: 'a1' }))).toBe(true);
    expect(withAppointment(v({ agencyId: 'ag', purpose: 'agency_appointment', appointmentId: 'a1' }))).toBe(true);
  });

  it('older agency visits keep their entry type', () => {
    expect(withAppointment(v({ agencyId: 'ag', purpose: 'agency_appointment' }))).toBe(true);
    expect(withAppointment(v({ agencyId: 'ag', purpose: 'agency_brings' }))).toBe(true);
    expect(withAppointment(v({ agencyId: 'ag', purpose: 'agency_no_appointment' }))).toBe(false);
  });

  it('a direct visit without an appointment link is "without"', () => {
    expect(withAppointment(v({ purpose: 'online' }))).toBe(false);
  });
});

describe('meeting type', () => {
  it('uses the one the arrival recorded', () => {
    expect(meetingModeOf(v({ meetingMode: 'online_meeting' }))).toBe('online_meeting');
  });
  it('reads an older visit from its location', () => {
    expect(meetingModeOf(v({ location: 'project' }))).toBe('project_visit');
    expect(meetingModeOf(v({ location: 'office' }))).toBe('marina_office');
    expect(meetingModeOf(v({ location: 'branch' }))).toBe('marina_office');
  });
});

// ── the dashboard figures, from a fixed set of visits ──────────────────────────────────────

type Visit = ReturnType<typeof visit>;
let seq = 0;
const visit = (over: Record<string, unknown>) => ({
  id: `v${++seq}`, agencyId: null, saleId: 's1', saleIds: ['s1'], purpose: 'old_customer,buy_condo', customerName: 'C',
  customerKind: null, broughtCustomer: null, onlineChannel: null, newAgencyName: null, visitAt: new Date('2026-09-22T05:00:00Z'),
  status: 'checked_in', interestedProjects: [], interestedQuota: null, appointmentId: null, meetingMode: null, location: 'office',
  ...over,
});

const VISITS: Visit[] = [
  // Agency — with appointment (gallery arrival, brought a new customer) · with (old entry type) · without
  visit({ agencyId: 'ag1', purpose: 'agency_appointment,buy_condo', broughtCustomer: 'yes', customerKind: 'new', appointmentId: 'a1', meetingMode: 'marina_office' }),
  visit({ agencyId: 'ag1', purpose: 'agency_appointment,orientation', broughtCustomer: 'no' }),
  visit({ agencyId: 'ag2', purpose: 'agency_no_appointment,buy_condo', broughtCustomer: 'yes', customerKind: 'existing', location: 'project' }),
  // Direct — Online with appointment (online meeting) · Online without · Call (new type) · old online "Direct Call" · walk-ins
  visit({ purpose: 'online,video_call', onlineChannel: 'facebook', appointmentId: 'a2', meetingMode: 'online_meeting', customerKind: 'existing' }),
  visit({ purpose: 'online,buy_condo', onlineChannel: 'line', customerKind: 'new' }),
  visit({ purpose: 'direct_call,buy_condo', appointmentId: 'a3', meetingMode: 'project_visit', customerKind: 'new' }),
  visit({ purpose: 'online,buy_condo', onlineChannel: 'direct_call' }),
  visit({ purpose: 'old_customer,payment_condo', customerKind: 'existing' }),
  visit({ purpose: 'old_customer,buy_condo', customerKind: 'new' }),
  // a New Agency Visit stays out of every visitor-flow number
  visit({ purpose: 'new_agency,orientation', newAgencyName: 'Prospect Co' }),
];

function prismaMock(visits: Visit[]) {
  return {
    officeVisit: { findMany: jest.fn().mockResolvedValue(visits) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 's1', name: 'Anna' }]) },
    agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag1', name: 'ABC' }, { id: 'ag2', name: 'XYZ' }]) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    dealStage: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
    // the AGENT column's lookups (2026-11-30)
    agencyStaff: { findMany: jest.fn().mockResolvedValue([]) },
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

describe('CRM 360 visitor flow with Gallery Appointments', () => {
  const run = (mode?: string) =>
    // a manager: the whole company's visits (a seller's sight: test/sight/seller-sight-sa.spec.ts)
    new Crm360Service(prismaMock(VISITS) as never).daily({ id: 'u-boss', role: 'manager' } as never, { dateFrom: '2026-09-22', dateTo: '2026-09-22', mode });

  it('splits the Direct branch into Online / Call / Walk-in — old "Direct Call" visits in Call', async () => {
    const r = await run();
    expect(r.visitorFlow.customers).toEqual({ walkin: 2, online: 2, call: 2 });
  });

  it('Online and Call split With / Without Appointment, then New / Existing', async () => {
    const r = await run();
    expect(r.directBranch.online.appt).toEqual({ with: 1, without: 1 });
    expect(r.directBranch.online.kind.with).toEqual({ new: 0, existing: 1, blank: 0 });
    expect(r.directBranch.online.kind.without).toEqual({ new: 1, existing: 0, blank: 0 });
    expect(r.directBranch.call.appt).toEqual({ with: 1, without: 1 });
    expect(r.directBranch.call.kind.without).toEqual({ new: 0, existing: 0, blank: 1 }); // never guessed
    expect(r.directBranch.walkin).toEqual({ total: 2, kind: { new: 1, existing: 1, blank: 0 } });
  });

  it('Agency: a gallery arrival counts as With Appointment; the brought customer splits New / Existing', async () => {
    const r = await run();
    expect(r.agencyBranch.appt).toEqual({ with: 2, without: 1 });
    expect(r.agencyBranch.broughtKind.with).toEqual({ new: 1, existing: 0, blank: 0 });
    expect(r.agencyBranch.broughtKind.without).toEqual({ new: 0, existing: 1, blank: 0 });
  });

  it('every lane adds up to the total visitors — nothing counted twice or dropped', async () => {
    const r = await run();
    const direct = r.visitorFlow.customers.walkin + r.visitorFlow.customers.online + r.visitorFlow.customers.call;
    expect(r.agencyBranch.appt.with + r.agencyBranch.appt.without + direct).toBe(r.kpis.totalVisitors);
    expect(r.kpis.totalVisitors).toBe(9); // the New Agency Visit is kept out
    const m = r.meetingModes.all;
    expect(m.marina_office + m.online_meeting + m.project_visit).toBe(9);
  });

  it('counts all three meeting types, and tells them apart', async () => {
    const r = await run();
    expect(r.meetingModes.all).toEqual({ marina_office: 6, online_meeting: 1, project_visit: 2 });
    expect(r.meetingModes.call).toEqual({ marina_office: 1, online_meeting: 0, project_visit: 1 });
  });

  it('the meeting filter narrows the whole flow to one type', async () => {
    const r = await run('project_visit');
    expect(r.kpis.totalVisitors).toBe(2);
    expect(r.meetingModes.filter).toBe('project_visit');
    expect(r.visitorFlow.customers.call).toBe(1);
    expect(r.agencyBranch.appt.without).toBe(1);
  });

  it('an unknown meeting filter is ignored rather than emptying the report', async () => {
    const r = await run('showroom');
    expect(r.kpis.totalVisitors).toBe(9);
    expect(r.meetingModes.filter).toBeNull();
  });

  it('online channels list only the Online lane — "Direct Call" is no longer a channel', async () => {
    const r = await run();
    expect(r.onlineChannels?.items.map((i) => i.key).sort()).toEqual(['facebook', 'line']);
    expect(r.onlineChannels?.total).toBe(2);
  });

  it('PIC · Purpose has a Call table of its own', async () => {
    const r = await run();
    expect(r.customerBranch.picPurpose.call.reduce((s, x) => s + x.count, 0)).toBe(2);
    expect(r.customerBranch.picPurpose.online.reduce((s, x) => s + x.count, 0)).toBe(2);
  });
});

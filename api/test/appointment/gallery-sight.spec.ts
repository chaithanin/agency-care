import { ForbiddenException } from '@nestjs/common';
import { GalleryAppointmentService } from '../../src/appointment/gallery-appointment.service';
import { HIDDEN_CUSTOMER_LABEL, maskAppointment } from '../../src/appointment/appointment-access';

/**
 * Gallery appointments under the customer sight (owner, 2026-12-10: "every seller can only see
 * this customer and agency list, only if we add him to deals he can see and join activities").
 *
 * The gallery's time slots stay on everybody's calendar — a seller booking the room has to see
 * that 14:00 is taken — but the customer on somebody else's slot is not theirs to read. So a slot
 * outside the reader's sight comes back with its customer blanked, and editing a booking is for
 * managers and the appointment's own people.
 */
const ANNA = { id: 'u-anna', name: 'Anna', role: 'sales', activeRole: 'sales' } as never;
const MGR = { id: 'u-mgr', name: 'Boss', role: 'manager', activeRole: 'manager' } as never;

const tomorrow = () => new Date(Date.now() + 24 * 3600_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

function row(over: Record<string, any> = {}) {
  const start = new Date(`${tomorrow()}T14:00:00+07:00`);
  return {
    id: 'a1', apptNo: 'APT-1', status: 'pending', meetingMode: 'marina_office', source: 'agency',
    directChannel: null, onlineChannel: null, agencyId: 'ag-bob', agency: { id: 'ag-bob', name: 'Bob Agency', code: 'BB' },
    leadId: 'l-bob', customerName: 'Mr. Bob Customer', contactPerson: 'Khun Nok', contactPhone: '0811111111',
    bringsCustomer: 'yes', customerKind: 'new', purposes: ['buy_condo'], projectIds: [],
    saleId: 'u-bob', sale: { id: 'u-bob', name: 'Bob' }, closerId: null, closer: null, coSaleIds: [], participantIds: [],
    createdById: 'u-bob', createdBy: { id: 'u-bob', name: 'Bob' }, notes: 'Wants a sea view', cancelReason: null,
    postponeCount: 0, originalDate: null, originalStartTime: null, apptDate: new Date(`${tomorrow()}T00:00:00Z`),
    startTime: start, endTime: new Date(start.getTime() + 3600_000), createdAt: new Date(), deletedAt: null,
    ...over,
  };
}

function db(current = row()) {
  const m: any = {
    appointment: {
      count: jest.fn().mockResolvedValue(1),
      findFirst: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue([current]),
      update: jest.fn(),
    },
    appointmentEvent: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ id: 'ev1', action: 'edited', changes: { customerName: ['Mr. X', 'Mr. Bob Customer'] }, reason: 'Customer called', at: new Date(), byUserId: 'u-bob' }]),
    },
    user: { findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(((where?.id?.in ?? []) as string[]).map((id) => ({ id, name: id })))) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    // Anna is a plain seller: employee e-anna, no team she leads, no deals, no customers of her own
    employee: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue({ id: 'e-anna', teamId: null, position: 'sales' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    agency: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue({ id: 'ag-bob' }) },
  };
  m.$transaction = jest.fn().mockImplementation((fn: any) => fn(m));
  return m;
}
const svc = (m: any) => new GalleryAppointmentService(m, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, { emit: jest.fn() } as never, null as never);

describe('somebody else\'s gallery slot', () => {
  it('is still listed — the room is booked — but its customer is blanked', async () => {
    const out = await svc(db()).list(ANNA, {});
    expect(out.items).toHaveLength(1);
    const [slot] = out.items as any[];
    expect(slot).toMatchObject({ id: 'a1', identityHidden: true, customerName: null, contactPerson: null, contactPhone: null, agency: null, notes: null });
    expect(JSON.stringify(slot)).not.toContain('Bob Customer');
    expect(JSON.stringify(slot)).not.toContain('0811111111');
    expect(JSON.stringify(slot)).not.toContain('Bob Agency');
  });

  it('opened on its own, shows who did what and when, never what it said', async () => {
    const one: any = await svc(db()).get(ANNA, 'a1');
    expect(one.identityHidden).toBe(true);
    expect(one.customerName).toBeNull();
    expect(one.events[0]).toMatchObject({ action: 'edited', changes: null, reason: null });
  });

  it('a manager reads it in full, with its history', async () => {
    const one: any = await svc(db()).get(MGR, 'a1');
    expect(one.identityHidden).toBeUndefined();
    expect(one.customerName).toBe('Mr. Bob Customer');
    expect(one.events[0].reason).toBe('Customer called');
  });

  it('is shown in full to the people on it', async () => {
    const mine = row({ saleId: 'u-anna', createdById: 'u-anna' });
    const [slot] = (await svc(db(mine)).list(ANNA, {})).items as any[];
    expect(slot.customerName).toBe('Mr. Bob Customer');
    expect(slot.identityHidden).toBeUndefined();
  });

  it('is shown in full when its customer is one of hers — joined through a deal', async () => {
    const m = db();
    m.booking.findMany.mockResolvedValue([{ leadId: 'l-bob', agencyId: null }]);
    const [slot] = (await svc(m).list(ANNA, {})).items as any[];
    expect(slot.customerName).toBe('Mr. Bob Customer');
  });

  it('a search by the customer\'s name matches only the slots she may read in full', async () => {
    const m = db();
    await svc(m).list(ANNA, { search: 'Bob' });
    const where = m.appointment.findMany.mock.calls[0][0].where;
    const [byNo, byIdentity] = where.AND[0].OR;
    expect(byNo).toEqual({ apptNo: { contains: 'Bob', mode: 'insensitive' } });
    expect(byIdentity.AND[0].OR).toEqual(expect.arrayContaining([{ saleId: { in: ['u-anna'] } }]));
  });

  it('cannot be edited by her — only a manager or the appointment\'s own people', async () => {
    const m = db();
    await expect(svc(m).update(ANNA, 'a1', { notes: 'mine now' } as never)).rejects.toThrow(ForbiddenException);
    await expect(svc(m).update(ANNA, 'a1', { notes: 'mine now' } as never)).rejects.toThrow(/people on this appointment/);
    expect(m.appointment.update).not.toHaveBeenCalled();
  });

  it('a co-seller or participant on it may edit it', async () => {
    for (const on of [{ coSaleIds: ['u-anna'], leadId: null }, { participantIds: ['u-anna'], leadId: null }]) {
      const m = db(row(on));
      m.appointment.update.mockImplementation(({ data }: any) => Promise.resolve(row({ ...on, ...data })));
      await expect(svc(m).update(ANNA, 'a1', { notes: 'Bring the floor plan' } as never)).resolves.toBeDefined();
    }
  });

  it('her own booking may not be moved onto a customer who is not hers', async () => {
    const m = db(row({ saleId: 'u-anna', createdById: 'u-anna', leadId: null }));
    m.customerLead.findUnique.mockResolvedValue({ id: 'l-bob', ownerIds: ['e-bob'], closerIds: [], teamId: null });
    await expect(svc(m).update(ANNA, 'a1', { leadId: 'l-bob' } as never)).rejects.toThrow(ForbiddenException);
    expect(m.appointment.update).not.toHaveBeenCalled();
  });
});

describe('the lead picker', () => {
  it('searches only the customers in her sight', async () => {
    const m = db();
    await svc(m).leadOptions(ANNA, 'Bob');
    const where = m.customerLead.findMany.mock.calls.at(-1)[0].where;
    expect(where.AND).toHaveLength(1);
    expect(JSON.stringify(where.AND)).toContain('e-anna');
  });

  it('a manager searches every lead', async () => {
    const m = db();
    await svc(m).leadOptions(MGR, 'Bob');
    expect(m.customerLead.findMany.mock.calls.at(-1)[0].where.AND).toBeUndefined();
  });
});

describe('the blanking itself', () => {
  it('keeps the slot (who, when, where) and drops the customer', () => {
    const v = maskAppointment(row() as any) as any;
    expect(v).toMatchObject({ id: 'a1', startTime: expect.any(Date), meetingMode: 'marina_office', saleId: 'u-bob', identityHidden: true });
    for (const k of ['customerName', 'contactPerson', 'contactPhone', 'notes', 'leadId', 'agencyId', 'agency']) expect(v[k]).toBeNull();
  });

  it('the calendar has a neutral title for it', () => {
    expect(HIDDEN_CUSTOMER_LABEL).toBe('Booked (customer hidden)');
  });
});

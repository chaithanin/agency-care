import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { OnlineSaleService } from '../../src/online-sale/online-sale.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import {
  canUseOnlineSale, cleanContact, intakeTarget, responseDueAt, responseStats, viewWhere,
} from '../../src/online-sale/online-sale.rules';
import { customerFromLead } from '../../src/integrations/meta/meta-leads.rules';
import { customerFromWa } from '../../src/integrations/meta/meta-whatsapp.rules';
import { markFirstContact } from '../../src/online-sale/first-contact';
import { CLOSED_LEAD_STATES, isClosedLeadStatus } from '../../src/customer-lead/lead-status';

/**
 * Online Sale, phase 1 (owner, 2026-11-27): Online Sale + managers see it; queue and bulk assign
 * with a notice to the seller; "Contacted"; a 1-hour first-answer target; a dashboard; WhatsApp on
 * the customer.
 */
const at = (bkk: string) => new Date(`${bkk}+07:00`);
const u = (id: string, role: string) => ({ id, role, activeRole: role }) as any;

describe('who sees Online Sale', () => {
  it('managers and up by role, Online Sale staff by position — never a field seller or marketing', () => {
    for (const r of ['manager', 'admin', 'super_admin']) expect(canUseOnlineSale(u('x', r), null)).toBe(true);
    expect(canUseOnlineSale(u('x', 'sales'), 'online_sale')).toBe(true);
    expect(canUseOnlineSale(u('x', 'sales'), 'sales')).toBe(false);
    expect(canUseOnlineSale(u('x', 'closer'), 'closer')).toBe(false);
    expect(canUseOnlineSale(u('x', 'marketing'), null)).toBe(false);
  });
});

describe('the 1-hour first-answer target', () => {
  it('inside 09:00–18:00 Bangkok: an hour later; outside: 10:00 the next working morning', () => {
    expect(responseDueAt(at('2026-11-27T10:00:00'))).toEqual(at('2026-11-27T11:00:00'));
    expect(responseDueAt(at('2026-11-27T17:30:00'))).toEqual(at('2026-11-27T18:30:00'));
    expect(responseDueAt(at('2026-11-27T20:15:00'))).toEqual(at('2026-11-28T10:00:00'));
    expect(responseDueAt(at('2026-11-27T03:00:00'))).toEqual(at('2026-11-27T10:00:00'));
    expect(responseDueAt(at('2026-11-27T09:00:00'))).toEqual(at('2026-11-27T10:00:00'));
    expect(responseDueAt(at('2026-11-27T18:00:00'))).toEqual(at('2026-11-28T10:00:00'));
  });

  it('counts from when the customer reached out; history read back (over a day old) gets no target', () => {
    const now = at('2026-11-27T12:00:00');
    expect(intakeTarget(at('2026-11-27T10:20:00'), now)).toEqual(at('2026-11-27T11:20:00'));
    expect(intakeTarget(null, now)).toEqual(at('2026-11-27T13:00:00'));
    expect(intakeTarget(at('2026-11-25T10:00:00'), now)).toBeNull();
  });

  it('every automatic intake sets it: Meta Lead Ads and WhatsApp from their own times, the Zoho SYNC only', () => {
    const now = at('2026-11-27T12:00:00');
    const fresh = customerFromLead({ id: 'L1', created_time: '2026-11-27T04:30:00+0000', field_data: [] } as any, { name: 'A', firstName: null, lastName: null, email: null, phone: null } as any, { formName: null, now });
    expect(fresh.responseDueAt).toEqual(at('2026-11-27T12:30:00'));
    const old = customerFromLead({ id: 'L2', created_time: '2026-09-01T04:30:00+0000', field_data: [] } as any, { name: 'B', firstName: null, lastName: null, email: null, phone: null } as any, { formName: null, now });
    expect(old.responseDueAt).toBeNull();
    expect(customerFromWa({ waId: '66800000000', profileName: 'C', sentAt: at('2026-11-27T11:50:00') }, now).responseDueAt).toEqual(at('2026-11-27T12:50:00'));
    const sync = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'zoho', 'zoho-sync.service.ts'), 'utf8');
    expect(sync).toContain('empByCode, withResponseTarget: true }');
    const importer = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'zoho', 'zoho-import.service.ts'), 'utf8');
    expect(importer).toContain('...(ctx.withResponseTarget ? { responseDueAt: intakeTarget(');
    // the November import and a review decision do not ask for it
    expect(importer.match(/withResponseTarget: true/g) ?? []).toHaveLength(0);
  });
});

describe('the queue views', () => {
  it('"mine" with no employee matches nobody; due and overdue leave closed, ended and lost leads out', () => {
    const now = at('2026-11-27T12:00:00');
    expect(viewWhere('mine', { employeeId: null, now, endOfToday: now })).toEqual({ ownerIds: { has: '__none__' } });
    expect(JSON.stringify(viewWhere('overdue', { employeeId: 'e', now, endOfToday: now }))).toContain('{"NOT":{"status":{"in":["closed","ended","lost"]}}}');
    expect(viewWhere('unassigned', { employeeId: 'e', now, endOfToday: now })).toEqual({ ownerIds: { isEmpty: true }, OR: [{ ownerName: null }, { ownerName: '' }] });
  });
});

describe('Contacted', () => {
  it('needs a method; a note needs text; the next follow-up is kept, cleared or set — never in the past', () => {
    const now = at('2026-11-27T12:00:00');
    expect(cleanContact({}, now)).toMatchObject({ error: expect.stringMatching(/How was the customer contacted/) });
    expect(cleanContact({ method: 'note' }, now)).toMatchObject({ error: expect.stringMatching(/needs its text/) });
    expect(cleanContact({ method: 'call' }, now)).toEqual({ method: 'call', note: null, nextFollowUpAt: undefined });
    expect(cleanContact({ method: 'call', nextFollowUpAt: null }, now)).toMatchObject({ nextFollowUpAt: null });
    expect(cleanContact({ method: 'call', nextFollowUpAt: '2026-11-20T10:00:00Z' }, now)).toMatchObject({ error: expect.stringMatching(/past/) });
    expect(cleanContact({ method: 'line', nextFollowUpAt: '2026-11-28T03:00:00Z' }, now)).toMatchObject({ method: 'line', nextFollowUpAt: new Date('2026-11-28T03:00:00Z') });
  });

  it('the first contact stamps firstContactedAt once; a later one only moves lastContactedAt; a note answers nobody', async () => {
    const lead: any = { id: 'c1', firstContactedAt: null, lastContactedAt: null, nextFollowUpAt: new Date('2026-12-01T03:00:00Z') };
    const records: any[] = [];
    const prisma: any = {
      customerLead: {
        findUnique: async () => lead,
        update: ({ data }: any) => ({ __op: () => Object.assign(lead, data) && { ...lead } }),
      },
      customerRecord: { create: ({ data }: any) => ({ __op: () => records.push(data) }) },
      $transaction: async (ops: any[]) => ops.map((o) => o.__op()),
      // the conditional write: only while still waiting
      $executeRawUnsafe: jest.fn(async (_sql: string, _id: string, at: Date) => {
        if (lead.firstContactedAt) return 0;
        lead.firstContactedAt = at; return 1;
      }),
    };
    const svc = new CustomerLeadService(prisma, {} as any, { log: jest.fn() } as any, {} as any, {} as any);
    const admin = { id: 'a1', role: 'admin', activeRole: 'admin' } as any;
    await svc.recordContact('c1', { method: 'note', note: 'Asked the project team about parking' }, admin);
    expect(lead.firstContactedAt).toBeNull(); // a note is not an answer
    expect(lead.lastContactedAt).toBeNull();
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    const r = await svc.recordContact('c1', { method: 'call', note: 'Interested in 1BR' }, admin);
    const first = lead.firstContactedAt;
    expect(first).toBeInstanceOf(Date);
    expect(r.firstContactedAt).toBe(first);
    expect(lead.nextFollowUpAt).toEqual(new Date('2026-12-01T03:00:00Z')); // kept
    await svc.recordContact('c1', { method: 'whatsapp', nextFollowUpAt: null }, admin);
    expect(lead.firstContactedAt).toBe(first);
    expect(lead.nextFollowUpAt).toBeNull(); // cleared on purpose
    expect(records.map((r) => r.kind)).toEqual(['contact_log', 'contact_log', 'contact_log']);
  });
});

describe('the first answer, from every path', () => {
  it('one conditional UPDATE: only a lead still waiting, only a contact after it arrived', async () => {
    const db = { $executeRawUnsafe: jest.fn(async () => 1) };
    expect(await markFirstContact(db, null)).toBe(false);
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
    const at = new Date('2026-11-27T05:00:00Z');
    expect(await markFirstContact(db, 'L1', at)).toBe(true);
    const [sql, id, when] = (db.$executeRawUnsafe.mock.calls[0] as any[]);
    expect(sql).toContain('"first_contacted_at" IS NULL');
    expect(sql).toContain('"created_at" <= $2');
    expect([id, when]).toEqual(['L1', at]);
    // already answered (0 rows) or a failed write: not stamped, never thrown
    expect(await markFirstContact({ $executeRawUnsafe: async () => 0 }, 'L1')).toBe(false);
    expect(await markFirstContact({ $executeRawUnsafe: async () => { throw new Error('db down'); } }, 'L1')).toBe(false);
    expect(await markFirstContact({} as any, 'L1')).toBe(false); // a fake or a broken client: still no throw
  });

  it('every way of reaching the customer stops the clock — not only the Contacted button', () => {
    const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
    const callers: [string[], string][] = [
      [['customer-lead', 'customer-lead.service.ts'], 'markFirstContact(this.prisma, customerLeadId, now)'],
      [['integrations', 'meta', 'meta-whatsapp.service.ts'], 'markFirstContact(this.prisma, m.customerLeadId)'],
      [['integrations', 'meta', 'meta-messaging.service.ts'], 'markFirstContact(this.prisma, chat?.customerLeadId, m.sentAt)'],
      [['inbox', 'inbox.service.ts'], 'markFirstContact(this.prisma, chat.customerLeadId, sentAt)'],
      [['automation', 'automation.service.ts'], 'markFirstContact(this.prisma, leadId)'],
      [['appointment', 'gallery-appointment.service.ts'], 'markFirstContact(this.prisma, before.leadId, now)'],
      [['agency-matrix', 'agency-matrix.service.ts'], 'markFirstContact(this.prisma, existing.id, date)'],
    ];
    for (const [file, call] of callers) expect(SRC(...file)).toContain(call);
  });
});

describe('closed leads', () => {
  it('one list: the customer service and Online Sale both read lead-status.ts', () => {
    expect([...CLOSED_LEAD_STATES]).toEqual(['closed', 'ended', 'lost']);
    expect(isClosedLeadStatus('lost')).toBe(true);
    expect(isClosedLeadStatus('active')).toBe(false);
    const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
    expect(SRC('customer-lead', 'customer-lead.service.ts')).toContain('const CLOSED_STATES: readonly string[] = CLOSED_LEAD_STATES;');
    expect(SRC('online-sale', 'online-sale.rules.ts')).toContain('{ NOT: { status: { in: [...CLOSED_LEAD_STATES] } } }');
    expect(SRC('online-sale', 'online-sale.service.ts')).toContain('NOT: { status: { in: [...CLOSED_LEAD_STATES] } }');
  });
});

// ─── the service ─────────────────────────────────────────────────────────────────────────────

function fakeDb(o: { leads?: any[]; employees?: any[] } = {}) {
  const leads: any[] = o.leads ?? [];
  const employees: any[] = o.employees ?? [
    { id: 'eOS', userId: 'uOS', position: 'online_sale', isActive: true, userActive: true, name: 'Ploy' },
    { id: 'eS1', userId: 'uS1', position: 'sales', isActive: true, userActive: true, name: 'Nok' },
    { id: 'eOff', userId: 'uOff', position: 'sales', isActive: false, userActive: true, name: 'Gone' },
    { id: 'eHR', userId: 'uHR', position: 'hr', isActive: true, userActive: true, name: 'HR' },
  ];
  const matches = (l: any, w: any): boolean => {
    if (!w) return true;
    if (w.AND) return w.AND.every((x: any) => matches(l, x));
    if (w.id?.in && !w.id.in.includes(l.id)) return false;
    if (w.leadType && l.leadType !== w.leadType) return false;
    if (w.NOT?.status?.in && w.NOT.status.in.includes(l.status)) return false;
    if (w.firstContactedAt === null && l.firstContactedAt) return false;
    if (w.responseDueAt?.lte && !(l.responseDueAt && l.responseDueAt <= w.responseDueAt.lte)) return false;
    if (w.responseAlertedAt === null && l.responseAlertedAt) return false;
    if (w.responseEscalatedAt === null && l.responseEscalatedAt) return false;
    return true;
  };
  const prisma: any = {
    employee: {
      findFirst: async ({ where }: any) => employees.find((e) => e.userId === where.userId) ?? null,
      findUnique: async ({ where }: any) => employees.find((e) => e.id === where.id) ?? null,
      findMany: async ({ where }: any) => employees.filter((e) => (!where.id?.in || where.id.in.includes(e.id))
        && (!where.position?.in || where.position.in.includes(e.position)) && (where.isActive === undefined || e.isActive === where.isActive)
        && (where.userId?.not !== null || e.userId) && (where.user?.isActive === undefined || e.userActive === where.user.isActive)),
    },
    customerLead: {
      findMany: async ({ where }: any) => leads.filter((l) => matches(l, where)),
      updateMany: async ({ where, data }: any) => { const hit = leads.filter((l) => where.id.in.includes(l.id)); hit.forEach((l) => Object.assign(l, data)); return { count: hit.length }; },
    },
  };
  // assigning goes through the customer's own update (deal sync + audit live there)
  const customers = { update: jest.fn(async (id: string, data: any) => Object.assign(leads.find((l) => l.id === id), data)) };
  return { prisma, leads, customers };
}
const outbox = () => ({ emit: jest.fn(async (_k: string, ids: string[]) => ids.length), managerUserIds: jest.fn(async () => ['uM1', 'uM2']) });
const service = (db: ReturnType<typeof fakeDb>, ob: any = outbox()) => new OnlineSaleService(db.prisma, ob, { log: jest.fn() } as any, db.customers as any);

describe('assigning', () => {
  it('a field seller is refused at the service — the guard lets role `sales` in only for Online Sale', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.assign(u('uS1', 'sales'), { leadIds: ['l1'], employeeId: 'eS1' })).rejects.toThrow(ForbiddenException);
  });

  it('only online leads, only to an active seller; the seller gets ONE message listing them', async () => {
    const db = fakeDb({ leads: [
      { id: 'l1', name: 'Anna', leadType: 'online', ownerIds: [] },
      { id: 'l2', name: 'Ben', leadType: 'online', ownerIds: ['eS1'] },
      { id: 'w1', name: 'Walk-in', leadType: 'walk_in', ownerIds: [] },
    ] });
    const ob = outbox();
    const svc = service(db, ob);
    const os = u('uOS', 'sales');
    await expect(svc.assign(os, { leadIds: ['l1', 'w1'], employeeId: 'eS1' })).rejects.toThrow(/Only online leads/);
    await expect(svc.assign(os, { leadIds: ['l1'], employeeId: 'eOff' })).rejects.toThrow(/active Sales, Closer or Online Sale/);
    await expect(svc.assign(os, { leadIds: ['l1'], employeeId: 'eHR' })).rejects.toThrow(/active Sales, Closer or Online Sale/);
    const r = await svc.assign(os, { leadIds: ['l1', 'l2'], employeeId: 'eS1' });
    expect(r).toMatchObject({ assigned: 1, unchanged: 1, told: true });
    expect(db.leads[0].ownerIds).toEqual(['eS1']);
    // one call per CHANGED lead, through the customer's own update — the same path as the customer page
    expect(db.customers.update).toHaveBeenCalledTimes(1);
    expect(db.customers.update).toHaveBeenCalledWith('l1', { ownerIds: ['eS1'] }, os);
    expect(ob.emit).toHaveBeenCalledTimes(1);
    expect(ob.emit.mock.calls[0][0]).toBe('lead_assigned');
    expect(ob.emit.mock.calls[0][1]).toEqual(['uS1']);
    expect((ob.emit.mock.calls[0] as any)[2].body).toContain('• Anna');
  });
});

describe('the reminder job', () => {
  it('reminds once when the hour comes (seller, or Online Sale staff while unassigned), then tells managers an hour later, once', async () => {
    const now = at('2026-11-27T12:00:00');
    const db = fakeDb({ leads: [
      { id: 'a', name: 'Unowned', leadType: 'online', ownerIds: [], firstContactedAt: null, responseDueAt: at('2026-11-27T11:50:00') },
      { id: 'b', name: 'Owned', leadType: 'online', ownerIds: ['eS1'], firstContactedAt: null, responseDueAt: at('2026-11-27T10:30:00') },
      { id: 'c', name: 'Answered', leadType: 'online', ownerIds: ['eS1'], firstContactedAt: at('2026-11-27T10:00:00'), responseDueAt: at('2026-11-27T10:30:00') },
      { id: 'd', name: 'Not yet', leadType: 'online', ownerIds: [], firstContactedAt: null, responseDueAt: at('2026-11-27T12:30:00') },
      { id: 'x', name: 'Lost', leadType: 'online', status: 'lost', ownerIds: ['eS1'], firstContactedAt: null, responseDueAt: at('2026-11-27T10:30:00') },
    ] });
    const ob = outbox();
    const svc = service(db, ob);
    const r1 = await svc.remind(now);
    expect(r1).toMatchObject({ due: 2, late: 1 });
    const due = ob.emit.mock.calls.filter((c) => c[0] === 'online_lead_response_due');
    expect(due.map((c) => c[1][0]).sort()).toEqual(['uOS', 'uS1']);
    const over = ob.emit.mock.calls.filter((c) => c[0] === 'online_lead_overdue');
    expect(over).toHaveLength(1);
    // managers AND Online Sale staff (owner, 2026-11-28) - a field seller or HR is not told
    expect(over[0][1]).toEqual(['uM1', 'uM2', 'uOS']);
    expect((over[0] as any)[2].body).toContain('• Owned');
    // the next run sends nothing again for the same leads
    ob.emit.mockClear();
    expect(await svc.remind(new Date(now.getTime() + 15 * 60_000))).toMatchObject({ due: 0, late: 0 });
    expect(ob.emit).not.toHaveBeenCalled();
    // a closed / lost lead is never chased
    const lost = db.leads.find((l) => l.id === 'x');
    expect(lost.responseAlertedAt).toBeUndefined();
    expect(lost.responseEscalatedAt).toBeUndefined();
  });

  it('the escalation reaches Online Sale staff once, even one who is also a manager; not one who left', async () => {
    const now = at('2026-11-27T12:00:00');
    const db = fakeDb({
      leads: [{ id: 'b', name: 'Late', leadType: 'online', ownerIds: ['eS1'], firstContactedAt: null, responseDueAt: at('2026-11-27T10:30:00'), responseAlertedAt: at('2026-11-27T10:30:00') }],
      employees: [
        { id: 'eS1', userId: 'uS1', position: 'sales', isActive: true, userActive: true, name: 'Nok' },
        { id: 'eOS', userId: 'uM1', position: 'online_sale', isActive: true, userActive: true, name: 'Ploy (also a manager)' },
        { id: 'eOS2', userId: 'uOS2', position: 'online_sale', isActive: true, userActive: true, name: 'Mint' },
        { id: 'eOS3', userId: 'uOS3', position: 'online_sale', isActive: false, userActive: true, name: 'Left' },
      ],
    });
    const ob = outbox();
    const r = await service(db, ob).remind(now);
    expect(r).toMatchObject({ late: 1 });
    const over = ob.emit.mock.calls.filter((c) => c[0] === 'online_lead_overdue');
    expect(over).toHaveLength(1);
    expect(over[0][1]).toEqual(['uM1', 'uM2', 'uOS2']);
  });

  it('an owner who left (or whose login is off) is not "told": the lead goes to Online Sale staff', async () => {
    const now = at('2026-11-27T12:00:00');
    const db = fakeDb({
      leads: [{ id: 'a', name: 'Orphan', leadType: 'online', ownerIds: ['eGone'], firstContactedAt: null, responseDueAt: at('2026-11-27T11:50:00') }],
      employees: [
        { id: 'eGone', userId: 'uGone', position: 'sales', isActive: true, userActive: false, name: 'Login off' },
        { id: 'eOS', userId: 'uOS', position: 'online_sale', isActive: true, userActive: true, name: 'Ploy' },
      ],
    });
    const ob = outbox();
    await service(db, ob).remind(now);
    expect(ob.emit.mock.calls.map((c) => c[1])).toEqual([['uOS']]);
    expect(db.leads[0].responseAlertedAt).toEqual(now);
  });

  it('nobody reachable: NOT marked as reminded, so the next run tries again', async () => {
    const now = at('2026-11-27T12:00:00');
    const db = fakeDb({
      leads: [{ id: 'a', name: 'Nobody', leadType: 'online', ownerIds: [], firstContactedAt: null, responseDueAt: at('2026-11-27T11:50:00') }],
      employees: [{ id: 'eOS', userId: 'uOS', position: 'online_sale', isActive: false, userActive: true, name: 'Left' }],
    });
    const ob = outbox();
    const r = await service(db, ob).remind(now);
    expect(r).toMatchObject({ due: 1, reminded: 0 });
    expect(db.leads[0].responseAlertedAt).toBeUndefined();
    // an outbox that sent nothing (switch off, dedup) does not mark it either
    const db2 = fakeDb({ leads: [{ id: 'b', name: 'Off', leadType: 'online', ownerIds: ['eS1'], firstContactedAt: null, responseDueAt: at('2026-11-27T11:50:00') }] });
    const silent = { emit: jest.fn(async () => 0), managerUserIds: jest.fn(async () => []) };
    await service(db2, silent).remind(now);
    expect(db2.leads[0].responseAlertedAt).toBeUndefined();
  });

  it('the same leads to the same person share a ref, whatever order they come in — a repeated run dedups', async () => {
    const mk = (order: string[]) => fakeDb({ leads: order.map((id) => ({ id, name: id, leadType: 'online', ownerIds: ['eS1'], firstContactedAt: null, responseDueAt: at('2026-11-27T11:50:00') })) });
    const refs: string[] = [];
    for (const order of [['p', 'q'], ['q', 'p']]) {
      const ob = outbox();
      await service(mk(order), ob).remind(at('2026-11-27T12:00:00'));
      refs.push((ob.emit.mock.calls[0] as any)[2].refId);
    }
    expect(refs[0]).toMatch(/^online-due:[0-9a-f]{16}$/);
    expect(refs[1]).toBe(refs[0]);
  });
});

describe('the web follows the same rule', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  it('the menu group, the sales menu and both routes are behind one check', () => {
    const access = WEB('auth', 'onlineSaleAccess.tsx');
    expect(access).toContain("export const ONLINE_SALE_ROLES = ['manager', 'admin', 'super_admin'] as const;");
    expect(access).toContain("export const ONLINE_SALE_POSITION = 'online_sale';");
    const layout = WEB('components', 'Layout.tsx');
    expect(layout).toContain("{ key: 'online', label: 'Online Sale', visible: seesOnline, items: onlineSaleItems }");
    expect(layout).toContain('[...salesNav, ...(seesOnline ? onlineSaleItems : [])]');
    const app = WEB('App.tsx');
    expect(app).toContain('<Route path="/online-sale" element={<OnlineSaleOnly><OnlineLeadsPage /></OnlineSaleOnly>} />');
    expect(app).toContain('<Route path="/online-sale/dashboard" element={<OnlineSaleOnly><OnlineDashboardPage /></OnlineSaleOnly>} />');
  });
});

describe('first-response figures', () => {
  it('only leads that had a target are counted; on time is against the target', () => {
    const now = at('2026-11-27T15:00:00');
    const s = responseStats([
      { createdAt: at('2026-11-27T10:00:00'), responseDueAt: at('2026-11-27T11:00:00'), firstContactedAt: at('2026-11-27T10:20:00') },
      { createdAt: at('2026-11-27T10:00:00'), responseDueAt: at('2026-11-27T11:00:00'), firstContactedAt: at('2026-11-27T12:00:00') },
      { createdAt: at('2026-11-27T13:00:00'), responseDueAt: at('2026-11-27T14:00:00'), firstContactedAt: null },
      { createdAt: at('2026-10-01T10:00:00'), responseDueAt: null, firstContactedAt: null }, // the November import: no target
    ], now);
    // answered after 20 and 120 minutes: the median is 70; decided = 2 answered + 1 waiting late
    expect(s).toEqual({ withTarget: 3, answered: 2, onTime: 1, onTimePct: 33, medianMinutes: 70, waitingLate: 1 });
  });

  it('a lead still inside its hour is neither on time nor late — the share is over decided leads only', () => {
    const now = at('2026-11-27T15:00:00');
    const s = responseStats([
      { createdAt: at('2026-11-27T10:00:00'), responseDueAt: at('2026-11-27T11:00:00'), firstContactedAt: at('2026-11-27T10:20:00') },
      { createdAt: at('2026-11-27T14:30:00'), responseDueAt: at('2026-11-27T15:30:00'), firstContactedAt: null }, // still inside
    ], now);
    expect(s).toMatchObject({ withTarget: 2, answered: 1, onTime: 1, onTimePct: 100, waitingLate: 0 });
    expect(responseStats([{ createdAt: now, responseDueAt: at('2026-11-27T16:00:00'), firstContactedAt: null }], now).onTimePct).toBeNull();
  });

  it('minutes are counted from when the customer reached out, not when the row was copied in', () => {
    const s = responseStats([
      { createdAt: at('2026-11-27T12:00:00'), originalCreatedAt: at('2026-11-27T11:00:00'), responseDueAt: at('2026-11-27T12:00:00'), firstContactedAt: at('2026-11-27T11:30:00') },
    ], at('2026-11-27T15:00:00'));
    expect(s.medianMinutes).toBe(30);
  });
});

describe('the dashboard query', () => {
  it('by arrival time, always with a start, capped; cancelled viewings and cancelled / legacy deals do not count', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'online-sale', 'online-sale.service.ts'), 'utf8');
    expect(src).toContain('OR: [{ originalCreatedAt: range }, { originalCreatedAt: null, createdAt: range }]');
    expect(src).toContain('gte: asked.gte ?? new Date(');
    expect(src).toContain('take: SUMMARY_CAP');
    expect(src).toContain('capped: leads.length >= SUMMARY_CAP');
    expect(src).toContain("status: { notIn: ['cancelled', 'no_show'] }");
    expect(src).toContain("status: { not: 'cancelled' }, NOT: { dataScope: 'legacy' }");
  });
});

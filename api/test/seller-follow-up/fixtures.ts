import { SellerFollowUpService, type FollowUpOf } from '../../src/seller-follow-up/seller-follow-up.service';
import { memoryDb, type Row } from '../support/memory-db';

/** 2026-12-08 is a Tuesday. 03:00Z is 10:00 in Bangkok. */
export const NOW = new Date('2026-12-08T03:00:00Z');
export const bkk = (day: string, time: string) => new Date(`${day}T${time}:00+07:00`);

export const ANNA = { id: 'u-anna', role: 'sales', activeRole: 'sales' } as any;
export const BEN = { id: 'u-ben', role: 'sales', activeRole: 'sales' } as any;
export const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

export const planRow = (id: string, over: Row = {}): Row => ({
  id, agencyId: 'ag1', employeeId: 'e-anna', status: 'pending', planDate: new Date('2026-12-08T00:00:00Z'), planTime: null,
  workflowTemplate: 'routine_visit', actionType: 'visit', purpose: ['relationship_visit'], note: 'planning notes', checklist: { brochure: true },
  workflowSteps: {}, outcome: null, nextActionType: null, nextActionAt: null, communicationType: null, checkinSkippedReason: null, workPhotos: [], ...over,
});

/** The follow-up service on a database that remembers. Everything sent to a phone is in `sent`. */
export function world(tables: Record<string, Row[]> = {}) {
  const db = memoryDb({
    agency: [{ id: 'ag1', name: 'Siam Property' }],
    employee: [
      { id: 'e-anna', userId: 'u-anna', name: 'Anna', isActive: true },
      { id: 'e-ben', userId: 'u-ben', name: 'Ben', isActive: true },
    ],
    visitPlan: [planRow('p1')], task: [], followUpTask: [], sellerFollowUp: [], visitReport: [], officeVisit: [], staffSchedule: [],
    ...tables,
  }, {
    unique: { sellerFollowUp: ['originType', 'originId'] },
    defaults: {
      sellerFollowUp: () => ({ planId: null, taskId: null, followUpTaskId: null, employeeId: null, userId: null, action: null, nextRingAt: null, ringCount: 0, lastRungAt: null, answeredAt: null, closedAt: null }),
      visitPlan: () => ({ status: 'pending', communicationType: null, checkinSkippedReason: null }),
      task: () => ({ status: 'pending', privateOwnerId: null, sourceType: null, sourceId: null }),
      followUpTask: () => ({ status: 'open' }),
    },
    relations: {
      visitPlan: (p, t) => ({
        agency: t.agency.find((a) => a.id === p.agencyId) ?? null,
        employee: t.employee.find((e) => e.id === p.employeeId) ?? null,
        report: t.visitReport.find((r) => r.visitPlanId === p.id) ?? null,
        checkin: p.checkin ?? null,
        attendees: p.attendees ?? [],
      }),
      task: (k, t) => ({ assignedTo: t.employee.find((e) => e.id === k.assignedToId) ?? null }),
    },
  });
  const sent: Array<{ how: string; userId: string; event?: string; title?: string; link?: string; ring?: string }> = [];
  const realtime = {
    emitChange: jest.fn(),
    emitToUser: jest.fn((userId: string, event: string, p: Row) => sent.push({ how: 'screen', userId, event, link: p.link })),
  };
  const notif = { createInAppFor: jest.fn(async (_key: string, userId: string, title: string, _b: string, _t: string, link: string, push: Row) => sent.push({ how: 'bell', userId, title, link, ring: push?.ring })) };
  const push = { sendToUser: jest.fn(async (userId: string, p: Row) => sent.push({ how: 'push', userId, title: p.title, link: p.link, ring: p.ring })) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const audit = { log: jest.fn() };
  const svc = new SellerFollowUpService(db as any, audit as any, realtime as any, notif as any, push as any, gate as any);
  const rings = () => sent.filter((s) => s.event === 'followup:ring');
  return { db, t: db.tables, svc, sent, rings, gate, audit, realtime, notif, push };
}

export const ofPlan = (over: Partial<FollowUpOf> = {}): FollowUpOf => ({
  type: 'visit_plan', id: 'p1', who: 'Siam Property', agencyId: 'ag1', employeeId: 'e-anna', employeeName: 'Anna', purpose: ['relationship_visit'], ...over,
});

/** Check and place, as every door does. */
export async function save(w: ReturnType<typeof world>, ask: Row, of = ofPlan(), now = NOW) {
  const next = await w.svc.check(of, ask, true, now);
  if (next) await w.svc.place(next, 'u-anna');
  return next;
}

import { ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { RecordChatService } from '../../src/record-chat/record-chat.service';
import { ledEmployeeIdsOf, teamOpensPlan } from '../../src/visit/visit-team';
import type { Row } from '../support/memory-db';
import { planRow, world } from '../seller-follow-up/fixtures';

/**
 * A team leader works on their team's plans (owner, 2026-12-10), and the files and the conversation
 * of those plans are part of the plan.
 *
 * The plan page already let them in. The files panel and the plan's chat asked the same rule
 * without the team, so a team leader opened a member's plan and was refused its files. Create
 * Visit Plans (2026-12-12) made this visible: a team leader planning for a member got the plans,
 * and every file was refused. These specs pin the team step in both places.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('the team step itself (visit-team.ts)', () => {
  const plan = { employeeId: 'e-member', attendees: [] };

  it("opens a member's plan to read and to write", async () => {
    const led = jest.fn(async () => ['e-lead', 'e-member']);
    await expect(teamOpensPlan({ role: 'sales', employeeId: 'e-lead' }, plan, 'read', led)).resolves.toBe(true);
    await expect(teamOpensPlan({ role: 'sales', employeeId: 'e-lead' }, plan, 'write', led)).resolves.toBe(true);
  });

  it('opens nothing outside the team', async () => {
    await expect(teamOpensPlan({ role: 'sales', employeeId: 'e-lead' }, plan, 'read', async () => ['e-lead', 'e-other'])).resolves.toBe(false);
    await expect(teamOpensPlan({ role: 'sales', employeeId: 'e-lead' }, plan, 'read', async () => [])).resolves.toBe(false);
  });

  it('an agency account and a plan with no owner never read the team', async () => {
    const led = jest.fn(async () => ['e-member']);
    await expect(teamOpensPlan({ role: 'agency_user', employeeId: 'e-lead' }, plan, 'read', led)).resolves.toBe(false);
    await expect(teamOpensPlan({ role: 'sales', employeeId: 'e-lead' }, { employeeId: null }, 'read', led)).resolves.toBe(false);
    expect(led).not.toHaveBeenCalled();
  });

  it('the team is what the shared sight says: empty for management and for somebody who leads none', async () => {
    const sights = (s: unknown) => ({ sightFor: jest.fn(async () => s) }) as never;
    await expect(ledEmployeeIdsOf(sights({ all: true }), { id: 'u' })).resolves.toEqual([]);
    await expect(ledEmployeeIdsOf(sights({ all: false, employeeIds: ['e-me'], teamIds: [] }), { id: 'u' })).resolves.toEqual([]);
    await expect(ledEmployeeIdsOf(sights({ all: false, employeeIds: ['e-me', 'e-mate'], teamIds: ['t1'] }), { id: 'u' })).resolves.toEqual(['e-me', 'e-mate']);
  });

  it('reads no deals: a team is people, not customers', async () => {
    const s = { sightFor: jest.fn(async () => ({ all: true })) };
    await ledEmployeeIdsOf(s as never, { id: 'u' });
    expect(s.sightFor).toHaveBeenCalledWith({ id: 'u' }, { deals: false });
  });

  it('the visit page reads the team through the same function', () => {
    const svc = SRC('visit', 'visit.service.ts');
    const method = /private async ledEmployeeIds\([\s\S]*?\n  }/.exec(svc)?.[0] ?? '';
    expect(method).toContain('return ledEmployeeIdsOf(this.sights, { ...user, employeeId });');
  });
});

// ─── the files panel ─────────────────────────────────────────────────────────

const LEAD = { userId: 'u-lead', role: 'sales', employeeId: 'e-lead' };
const ANNA = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };
const OTHER = { userId: 'u-other', role: 'sales', employeeId: 'e-other' };
const SOURCE = {
  id: 'f1', entity: 'visit_plan', entityId: 'vp1', path: 'private/attachments/visit_plan/brochure.pdf',
  name: 'brochure.pdf', contentType: 'application/pdf', size: 2048, uploadedById: 'u-lead', createdAt: new Date(),
};

/**
 * Plans vp1-vp3 are Anna's. Team t1 is led by e-lead, and Anna is on it. Bob's plan vpb is outside the team.
 * `teamFails` makes the team read throw, to show it refuses rather than opens.
 */
function filesDb(opts: { attendees?: Record<string, string[]>; teamFails?: boolean } = {}) {
  const owners: Record<string, string> = { vp1: 'e-anna', vp2: 'e-anna', vp3: 'e-anna', vpb: 'e-bob' };
  const employees = [
    { id: 'e-lead', userId: 'u-lead', teamId: 't1' },
    { id: 'e-anna', userId: 'u-anna', teamId: 't1' },
    { id: 'e-other', userId: 'u-other', teamId: null },
    { id: 'e-bob', userId: 'u-bob', teamId: null },
  ];
  return {
    visitPlan: {
      findUnique: jest.fn(async ({ where }: any) => (owners[where.id]
        ? { employeeId: owners[where.id], attendees: (opts.attendees?.[where.id] ?? []).map((employeeId) => ({ employeeId })) }
        : null)),
    },
    employee: {
      findUnique: jest.fn(async ({ where }: any) => employees.find((e) => e.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => employees.find((e) => e.userId === where.userId) ?? null),
      findMany: jest.fn(async ({ where }: any) => employees.filter((e) => e.teamId && where.teamId.in.includes(e.teamId))),
    },
    team: {
      findMany: jest.fn(async ({ where }: any) => {
        if (opts.teamFails) throw new Error('database went away');
        return where.leaderId === 'e-lead' ? [{ id: 't1' }] : [];
      }),
    },
    attachment: {
      findUnique: jest.fn().mockResolvedValue(SOURCE),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }: any) => ({ id: 'new', createdAt: new Date(), ...data })),
      groupBy: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(async ({ data }: any) => ({ count: data.length })),
    },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}
const storage = { savePrivate: jest.fn(async () => ({ path: 'private/attachments/visit_plan/x.pdf' })) };
const files = (d: unknown) => new AttachmentsService(d as never, storage as never);
const PDF = { buffer: Buffer.from('x'), originalname: 'guide.pdf', mimetype: 'application/pdf', size: 1 };

describe("a team leader and the files on a member's plan", () => {
  it('reads them and adds to them', async () => {
    const d = filesDb();
    await expect(files(d).list(LEAD, 'visit_plan', 'vp1')).resolves.toEqual([]);
    await expect(files(d).add(LEAD, 'visit_plan', 'vp1', PDF)).resolves.toMatchObject({ entityId: 'vp1', name: 'guide.pdf' });
  });

  it('copies a file to every plan made for a member, reading the team ONCE', async () => {
    const d = filesDb();
    const res = await files(d).copyTo(LEAD, 'f1', ['vp2', 'vp3']);
    expect(res).toEqual({ copied: 2, failed: [] });
    expect(d.team.findMany).toHaveBeenCalledTimes(1);
  });

  it('a plan outside the team is still refused, and named back on a copy', async () => {
    const d = filesDb();
    await expect(files(d).list(LEAD, 'visit_plan', 'vpb')).rejects.toBeInstanceOf(ForbiddenException);
    const res = await files(d).copyTo(LEAD, 'f1', ['vp2', 'vpb']);
    expect(res).toEqual({ copied: 1, failed: [{ entityId: 'vpb', reason: 'This is not your plan' }] });
  });

  it('somebody who leads no team gets nothing new', async () => {
    const d = filesDb();
    await expect(files(d).list(OTHER, 'visit_plan', 'vp1')).rejects.toThrow('This is not your plan');
  });

  it('an attendee who leads no team still reads and does not write', async () => {
    const d = filesDb({ attendees: { vp1: ['e-other'] } });
    await expect(files(d).list(OTHER, 'visit_plan', 'vp1')).resolves.toEqual([]);
    await expect(files(d).add(OTHER, 'visit_plan', 'vp1', PDF)).rejects.toThrow(/attended this visit/);
  });

  it("the plan's own seller costs no team read", async () => {
    const d = filesDb();
    await files(d).list(ANNA, 'visit_plan', 'vp1');
    await files(d).copyTo(ANNA, 'f1', ['vp2', 'vp3']);
    expect(d.team.findMany).not.toHaveBeenCalled();
  });

  it('a team read that fails refuses, never opens', async () => {
    const d = filesDb({ teamFails: true });
    await expect(files(d).list(LEAD, 'visit_plan', 'vp1')).rejects.toThrow('This is not your plan');
  });

  it('the closer difference pinned in visit-access.spec is left as it is', () => {
    // A closer still counts as management for files (attachments.rules MANAGER_ROLES), a known and
    // reported difference that this change neither widens nor closes.
    expect(SRC('attachments', 'attachments.rules.ts')).toContain("const MANAGER_ROLES = ['manager', 'super_admin', 'admin', 'closer'];");
  });
});

// ─── the plan's conversation ─────────────────────────────────────────────────

const as = (key: string, role = 'sales') => ({ id: `u-${key}`, name: key, role, activeRole: role }) as any;

/** Anna's plan p1. Lea leads team t1, which Anna is on. Ben is on no team. */
function chatWorld(tables: Record<string, Row[]> = {}) {
  const person = (key: string, role: string) => ({ id: `u-${key}`, name: key, role, isActive: true });
  const w = world({
    user: [person('anna', 'sales'), person('lea', 'sales'), person('ben', 'sales'), person('mgr', 'manager')],
    employee: [
      { id: 'e-anna', userId: 'u-anna', name: 'anna', isActive: true, position: null, teamId: 't1' },
      { id: 'e-lea', userId: 'u-lea', name: 'lea', isActive: true, position: null, teamId: 't1' },
      { id: 'e-ben', userId: 'u-ben', name: 'ben', isActive: true, position: null, teamId: null },
      { id: 'e-mgr', userId: 'u-mgr', name: 'mgr', isActive: true, position: null, teamId: null },
    ],
    team: [{ id: 't1', name: 'Team 1', leaderId: 'e-lea', isActive: true }],
    taskComment: [], customerLead: [],
    ...tables,
  });
  for (const u of w.t.user) u.employee = w.t.employee.find((e) => e.userId === u.id) ?? null;
  const notify = { createInAppFor: jest.fn(async () => ({ id: 'n' })) } as any;
  const tasks = { tasksOfMessages: async () => new Map() } as any;
  const chat = new RecordChatService(w.db as any, w.audit as any, w.realtime as any, notify, {} as any, tasks, w.svc);
  return { ...w, chat, notify };
}

describe("a team leader and a member's plan conversation", () => {
  it('reads it and writes in it', async () => {
    const w = chatWorld();
    await expect(w.chat.read(as('lea'), 'visit_plan', 'p1')).resolves.toBeTruthy();
    await expect(w.chat.write(as('lea'), 'visit_plan', 'p1', 'Ask them about the new project', [])).resolves.toBeTruthy();
  });

  it('somebody outside the team is still refused', async () => {
    const w = chatWorld();
    await expect(w.chat.read(as('ben'), 'visit_plan', 'p1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a team leader tagged on it is told, with a link to the plan', async () => {
    const w = chatWorld();
    await w.chat.write(as('mgr', 'manager'), 'visit_plan', 'p1', 'please look', ['u-lea']);
    const toLea = w.notify.createInAppFor.mock.calls.find((c: unknown[]) => c[1] === 'u-lea');
    expect(toLea?.[5]).toContain('p1');
  });

  it('the plan of the fixtures belongs to Anna', () => {
    expect(planRow('p1').employeeId).toBe('e-anna');
  });
});

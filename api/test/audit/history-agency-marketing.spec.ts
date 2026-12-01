import * as fs from 'fs';
import * as path from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyTransferService } from '../../src/agency-transfer/agency-transfer.service';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import { AgencyScoresController } from '../../src/agency-scores/agency-scores.controller';
import { AcquisitionService } from '../../src/acquisition/acquisition.service';
import { AgencyPromotionService } from '../../src/agency-promotion/agency-promotion.service';
import { MessageService } from '../../src/promotion-message/message.service';
import { VisitService } from '../../src/visit/visit.service';
import { OnboardingService } from '../../src/onboarding/onboarding.service';
import { AssignmentPlanController } from '../../src/assignment-plan/assignment-plan.controller';
import { auditAssignments } from '../../src/assignment/assignment-audit';
import { AutoAssignService } from '../../src/autoassign/autoassign.service';
import { AgencySalesService } from '../../src/agency-sales/agency-sales.service';
import { PosmService } from '../../src/posm/posm.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { CallingService } from '../../src/calling/calling.service';
import { FollowupService } from '../../src/followup/followup.service';
import { changedFields } from '../../src/audit/audit-changes';
import { describeAudit } from '../../src/audit-logs/describe-audit.rules';
import { linkOf, pageEntityOf } from '../../../web/src/utils/activityHistory';

/**
 * History for the agency side, field work and marketing (owner, 2026-12-01).
 *
 * What he asked (30 Nov, repeated 1 Dec): "history activities logs - the running list of all our
 * staff activities, updates ... whom edit information or add new information", on every page.
 * #471 put the History button on every page; about 25 modules still wrote no audit row, so their
 * History was empty.
 *
 * What was wrong in this area: Agency Scores, New Acquisition, the Assignment Planner, Auto Assign,
 * Promotion Messages, Marketing Materials (POSM / inventory / distribution), the call log, Agency
 * Sales uploads and links, Venio deal import, CTN delivery retry and Booking events reprocess wrote
 * nothing at all; Agency Promotions wrote only their own per-promotion trail; and inside modules
 * that did write (agencies, matrix, visits, transfers, onboarding, social posts, agency requests)
 * a set of routes was silent - office staff, agency files, commissions, LINE link, deleting an
 * agency, matrix tags / substitutes / moves, a visit's contact, photos, follow-ups, report and
 * check-out, cancelling a transfer, opening a request's task, editing an old-style social post.
 *
 * What this proves, per module: the write records exactly ONE row with the right entity, action
 * and id, and the fields that changed; an audit that fails does not fail the write; no phone, email,
 * LINE code, file path or message text is copied into the row; the page rule opens on the entity.
 */

type Row = [string | undefined, string, string, string | undefined, Record<string, unknown> | undefined];
const recorder = () => {
  const rows: Row[] = [];
  return { rows, audit: { log: async (...a: unknown[]) => { rows.push(a as Row); } } };
};
/** An audit service whose every write fails - the user's write must still succeed. */
const broken = { log: async () => { throw new Error('audit table is down'); } };
const tick = () => new Promise((r) => setImmediate(r));
const json = (x: unknown) => JSON.stringify(x);

const apiSrc = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const read = (p: string) => fs.readFileSync(p, 'utf8');

// ─────────────────────────────────────────────────────────────────────────────
describe('changedFields - only the edited fields, only the allowed ones', () => {
  it('reports a changed field with before and after; an unchanged or unsent one is not reported', () => {
    const d = changedFields({ name: 'A', grade: 'B', notes: 'x' }, { name: 'A', grade: 'C' }, ['name', 'grade', 'notes']);
    expect(d).toEqual({ changes: ['grade'], before: { grade: 'B' }, after: { grade: 'C' } });
  });
  it('never compares (or copies) a field outside the list', () => {
    const d = changedFields({ phone: '081' }, { phone: '089', name: 'N' }, ['name']);
    expect(d.changes).toEqual(['name']);
    expect(json(d)).not.toContain('089');
  });
  it('dates and arrays compare by value', () => {
    expect(changedFields({ d: new Date('2026-12-01T00:00:00Z'), t: ['b', 'a'] }, { d: new Date('2026-12-01T00:00:00Z'), t: ['a', 'b'] }, ['d', 't']).changes).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Agencies: office staff, files, commissions, LINE, delete', () => {
  const build = (db: Record<string, unknown>, audit: unknown) =>
    new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never,
      { refreshFor: async () => undefined } as never, {} as never, undefined, audit as never);

  it('adding office staff: one row on the AGENCY, the staff name, never the phone or email', async () => {
    const { rows, audit } = recorder();
    const db = {
      agency: { findUnique: async () => ({ id: 'ag1' }) },
      agencyStaff: { create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 's1', ...data }) },
    };
    await build(db, audit).addStaff('ag1', { name: 'Somchai', phone: '0812345678', email: 'x@y.co' }, 'u1');
    await tick();
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(0, 4)).toEqual(['u1', 'update', 'agency', 'ag1']);
    expect(rows[0][4]).toMatchObject({ note: 'added office staff Somchai', staffId: 's1' });
    expect(json(rows[0])).not.toMatch(/0812345678|x@y\.co/);
  });

  it('editing office staff names the changed fields; a contact detail is named, never copied', async () => {
    const { rows, audit } = recorder();
    const before = { id: 's1', agencyId: 'ag1', name: 'Somchai', position: 'Sales', phone: '0811111111', soldForUs: false, isActive: true };
    const db = {
      agencyStaff: {
        findUnique: async () => before,
        update: async ({ data }: { data: Record<string, unknown> }) => ({ ...before, ...data }),
      },
    };
    await build(db, audit).updateStaff('s1', { position: 'Manager', phone: '0899999999', name: 'Somchai' }, 'u1');
    await tick();
    expect(rows).toHaveLength(1);
    const m = rows[0][4]!;
    expect(rows[0].slice(0, 4)).toEqual(['u1', 'update', 'agency', 'ag1']);
    expect(m.changes).toEqual(['position', 'phone']);
    expect(m.before).toEqual({ position: 'Sales' });
    expect(m.after).toEqual({ position: 'Manager' });
    expect(json(m)).not.toMatch(/0811111111|0899999999/);
  });

  it('a LINE link code is recorded as issued, never the code itself', async () => {
    const { rows, audit } = recorder();
    let code = '';
    const db = {
      agency: {
        findUnique: async () => ({ id: 'ag1', name: 'Sun Realty', lineUserId: null }),
        update: async ({ data }: { data: { lineBindCode: string } }) => { code = data.lineBindCode; return {}; },
      },
    };
    await build(db, audit).generateLineBindCode('ag1', 'u1');
    await tick();
    expect(rows).toHaveLength(1);
    expect(rows[0][4]).toMatchObject({ name: 'Sun Realty', changes: ['lineBindCode'] });
    expect(code).toMatch(/^AG-/);
    expect(json(rows[0])).not.toContain(code);
  });

  it('an agreement file is named by its file name, never by its private storage path', async () => {
    const { rows, audit } = recorder();
    const db = { agency: { findUnique: async () => ({ agreementFiles: [] }), update: async () => ({}) } };
    await build(db, audit).addAgreementFile('ag1', { name: 'contract.pdf', path: 'agreements/secret-key-123.pdf', type: 'application/pdf', size: 10 }, 'u1');
    await tick();
    expect(rows).toHaveLength(1);
    expect(rows[0][4]).toMatchObject({ note: 'uploaded agreement contract.pdf' });
    expect(json(rows[0])).not.toContain('secret-key-123');
  });

  it('deleting an agency is a delete row with its name; pausing automation shows before and after', async () => {
    const { rows, audit } = recorder();
    const db = {
      agency: {
        findUnique: async () => ({ id: 'ag1', name: 'Sun Realty', automationPaused: false }),
        delete: async () => ({}), update: async () => ({}),
      },
      agencyAssignment: { count: async () => 0 }, booking: { count: async () => 0 }, customerLead: { count: async () => 0 },
    };
    const svc = build(db, audit);
    await svc.remove('ag1', 'u1');
    await svc.toggleAutomation('ag1', 'u1');
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'delete', 'agency', 'ag1'], ['u1', 'update', 'agency', 'ag1']]);
    expect(describeAudit(rows[1][1], rows[1][2], rows[1][4])).toBe('Updated agency Sun Realty - automationPaused: false to true');
  });

  it('a failing audit log does not fail the write; no acting user = no row', async () => {
    const db = {
      agency: { findUnique: async () => ({ id: 'ag1' }) },
      agencyStaff: { create: async () => ({ id: 's1', name: 'A' }) },
    };
    await expect(build(db, broken).addStaff('ag1', { name: 'A' }, 'u1')).resolves.toMatchObject({ id: 's1' });
    const { rows, audit } = recorder();
    await build(db, audit).addStaff('ag1', { name: 'A' });
    await tick();
    expect(rows).toEqual([]);
  });

  it('the controller passes the signed-in person on every one of these routes', () => {
    const ctl = read(apiSrc('agency', 'agency.controller.ts'));
    for (const call of ['addAgreementFile(', 'removeAgreementFile(id, body.path, user?.id)', 'setOriginalMessageFile(', 'setFocus(id, isFocus, user?.id)',
      'addStaff(id, body, user?.id)', 'updateStaff(staffId, body, user?.id)', 'removeStaff(staffId, user?.id)', 'geocodeMissing(limit ? Number(limit) : 50, user?.id)',
      'bulkImport(body.rows ?? [], user?.id)', 'importMaster(body.rows ?? [], user?.id)', 'remove(id, user?.id)', 'deleteCommission(id, cid, user?.id)',
      'toggleAutomation(id, user?.id)', 'generateLineBindCode(id, user?.id)', 'unlinkLine(id, user?.id)']) {
      expect(ctl).toContain(call);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Agency transfers: cancelling is the third way a request ends', () => {
  it('cancel writes one agency_transfer row with the status move', async () => {
    const { rows, audit } = recorder();
    const db = { agencyTransferRequest: { findUnique: async () => ({ id: 't1', requestedById: 'u1', status: 'pending' }), update: async () => ({}) } };
    const svc = new AgencyTransferService(db as never, audit as never, { emitChange: () => undefined } as never, {} as never);
    await svc.cancel({ id: 'u1', role: 'sales' } as never, 't1');
    await tick();
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(0, 4)).toEqual(['u1', 'update', 'agency_transfer', 't1']);
    expect(rows[0][4]).toMatchObject({ changes: ['status'], after: { status: 'cancelled' } });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Agency Matrix: tags, removing a cell, substitute, move', () => {
  const realtime = { emitChange: () => undefined };
  const manager = { id: 'u1', role: 'manager' } as never;

  it('changing a mark\'s tags is one agency_matrix row on the agency, with the tags before and after', async () => {
    const { rows, audit } = recorder();
    const db = {
      agencyActivityMark: {
        findUnique: async () => ({ id: 'm1', employeeId: 'e1', agencyId: 'ag1', tags: ['report'], date: new Date('2026-12-01T00:00:00Z'), activityType: 'visit' }),
        update: async () => ({ tags: ['report', 'need_answer'] }),
      },
    };
    await new AgencyMatrixService(db as never, {} as never, realtime as never, {} as never, audit as never).updateTags(manager, 'm1', ['report', 'need_answer']);
    await tick();
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(0, 4)).toEqual(['u1', 'update', 'agency_matrix', 'ag1']);
    expect(rows[0][4]).toMatchObject({ changes: ['tags'], before: { tags: 'report' }, after: { tags: 'report, need_answer' }, via: 'matrix' });
  });

  it('removing a planned visit from the Matrix is recorded on that visit plan', async () => {
    const { rows, audit } = recorder();
    const db = {
      visitPlan: { findUnique: async () => ({ id: 'vp1', employeeId: 'e1', status: 'pending' }), update: async () => ({}) },
    };
    await new AgencyMatrixService(db as never, {} as never, realtime as never, {} as never, audit as never).removeMark(manager, 'vp:vp1');
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'update', 'visit_plan', 'vp1']]);
    expect(rows[0][4]).toMatchObject({ before: { status: 'pending' }, after: { status: 'cancelled' } });
  });

  it('every silent Matrix write now records, through the one helper, after the write', () => {
    const src = read(apiSrc('agency-matrix', 'agency-matrix.service.ts'));
    const body = (name: string) => src.slice(src.indexOf(`async ${name}(`), src.indexOf('\n  }\n', src.indexOf(`async ${name}(`)));
    for (const m of ['upsertMark', 'removeMark', 'updateTags', 'substitute', 'reschedulePlan']) {
      expect(body(m)).toMatch(/this\.audited\(user\.id|this\.audit\?\.log\(user\.id/);
    }
    // the photo and the GPS of a mark are never in its History row
    expect(src.slice(src.indexOf('One upsert both creates and edits'), src.indexOf('One upsert both creates and edits') + 400)).not.toMatch(/photoUrl|latitude|longitude/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Agency Scores', () => {
  it('create, edit (changed fields only) and delete each write one agency_score row', async () => {
    const { rows, audit } = recorder();
    const db = {
      agencyScore: {
        create: async () => ({ id: 'sc1' }),
        findUnique: async () => ({ id: 'sc1', grade: 'B', overallScore: 60, notes: 'ok' }),
        update: async () => ({ id: 'sc1' }),
        delete: async () => ({ id: 'sc1', agencyId: 'ag1', year: 2026, month: 11, grade: 'A' }),
      },
    };
    const ctl = new AgencyScoresController(db as never, {} as never, audit as never);
    const req = { user: { id: 'u1' } };
    await ctl.create(req, { agencyId: 'ag1', month: 11, year: 2026, overallScore: 60, grade: 'B' });
    await ctl.update('sc1', { grade: 'A', overallScore: 60 }, req);
    await ctl.remove('sc1', req);
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', 'agency_score', 'sc1'], ['u1', 'update', 'agency_score', 'sc1'], ['u1', 'delete', 'agency_score', 'sc1'],
    ]);
    expect(rows[1][4]).toEqual({ changes: ['grade'], before: { grade: 'B' }, after: { grade: 'A' } });
  });

  it('a failing audit does not fail saving a score', async () => {
    const db = { agencyScore: { create: async () => ({ id: 'sc1' }) } };
    await expect(new AgencyScoresController(db as never, {} as never, broken as never)
      .create({ user: { id: 'u1' } }, { agencyId: 'ag1', month: 1, year: 2026 })).resolves.toEqual({ id: 'sc1' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('New Acquisition (recruiting leads)', () => {
  const lead = { id: 'l1', agencyName: 'Blue Homes', status: 'new_lead', phone: '0810000000', notes: 'n', assignedToId: null };
  const db = () => ({
    agencyLead: {
      create: async () => ({ ...lead }),
      findUnique: async () => ({ ...lead }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...lead, ...data }),
    },
  });

  it('create, edit and a pipeline step each write one agency_lead row; a stage move says from and to', async () => {
    const { rows, audit } = recorder();
    const svc = new AcquisitionService(db() as never, audit as never);
    await svc.create('u1', { agencyName: 'Blue Homes', phone: '0810000000' });
    await svc.update('l1', { notes: 'better', phone: '0899999999' }, 'u1');
    await svc.saveQualification('l1', { result: 'not_qualified' }, 'u1');
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', 'agency_lead', 'l1'], ['u1', 'update', 'agency_lead', 'l1'], ['u1', 'update', 'agency_lead', 'l1'],
    ]);
    expect(rows[1][4]).toMatchObject({ name: 'Blue Homes', changes: ['notes', 'phone'], before: { notes: 'n' }, after: { notes: 'better' } });
    expect(json(rows)).not.toMatch(/0810000000|0899999999/);
    expect(rows[2][4]).toMatchObject({ changes: ['status'], before: { status: 'new_lead' }, after: { status: 'not_qualified' } });
  });

  it('the row is written after the write, so a refused write leaves none; a failing audit fails nothing', async () => {
    const { rows, audit } = recorder();
    const bad = { agencyLead: { findUnique: async () => ({ ...lead }), update: async () => { throw new Error('db'); } } };
    await expect(new AcquisitionService(bad as never, audit as never).saveTraining('l1', {}, 'u1')).rejects.toThrow('db');
    await tick();
    expect(rows).toEqual([]);
    await expect(new AcquisitionService(db() as never, broken as never).saveTraining('l1', {}, 'u1')).resolves.toMatchObject({ id: 'l1' });
  });

  it('every acquisition route passes the signed-in person', () => {
    const ctl = read(apiSrc('acquisition', 'acquisition.controller.ts'));
    const writes = ctl.match(/@(Post|Patch)\(/g) ?? [];
    expect(writes).toHaveLength(15);
    // 13 pass `u?.id` as the last argument; create and saveApproval already took the caller.
    expect(ctl.match(/u\?\.id\)/g) ?? []).toHaveLength(13);
    expect(ctl).toContain('this.svc.create(u.id, dto)');
    expect(ctl).toContain('this.svc.saveApproval(id, u.id, dto)');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Agency Promotions: the shared History, next to the promotion\'s own trail', () => {
  const promo = { id: 'p1', title: 'Year-end bonus', promotionNumber: 'AP-0001', status: 'draft', createdById: 'u1', startDate: new Date(), endDate: new Date() };
  const trail: unknown[] = [];
  const db = () => ({
    agencyPromotion: { findUnique: async () => ({ ...promo }), update: async () => ({}) },
    agencyPromotionAuditLog: { createMany: async (a: unknown) => { trail.push(a); } },
    promotionTemplate: { create: async () => ({ id: 't1' }) },
  });
  const actor = { id: 'u1', role: 'manager', name: 'Kate' };

  it('submit and cancel each write one agency_promotion row with the status move; the own trail still gets its row', async () => {
    const { rows, audit } = recorder();
    const svc = new AgencyPromotionService(db() as never, audit as never);
    jest.spyOn(svc, 'findOne').mockResolvedValue({ id: 'p1' });
    await svc.submit('p1', actor);
    await svc.cancel('p1', { reason: 'budget' }, actor);
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'update', 'agency_promotion', 'p1'], ['u1', 'update', 'agency_promotion', 'p1']]);
    expect(rows[0][4]).toMatchObject({ title: 'Year-end bonus', before: { status: 'draft' }, after: { status: 'pending_approval' } });
    expect(rows[1][4]).toMatchObject({ reason: 'budget', after: { status: 'cancelled' } });
    expect(trail.length).toBeGreaterThanOrEqual(2);
  });

  it('a template is its own record type (promotion_template), and a failing audit fails nothing', async () => {
    const { rows, audit } = recorder();
    await new AgencyPromotionService(db() as never, audit as never)
      .createTemplate({ name: 'Std', title: 'Std', promotionType: 'x', offers: [] } as never, { id: 'u1', role: 'admin' });
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'create', 'promotion_template', 't1']]);
    const svc = new AgencyPromotionService(db() as never, broken as never);
    jest.spyOn(svc, 'findOne').mockResolvedValue({ id: 'p1' });
    await expect(svc.submit('p1', actor)).resolves.toEqual({ id: 'p1' });
  });

  it('long texts are named as changed, never copied (terms, offers, projects)', () => {
    const src = read(apiSrc('agency-promotion', 'agency-promotion.service.ts'));
    expect(src).toContain("const LONG = ['terms', 'offers', 'projects'];");
    expect(src).toMatch(/before: Object\.fromEntries\(short\.map/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Promotion messages', () => {
  it('create and edit write promotion_message rows; the message body is never copied', async () => {
    const { rows, audit } = recorder();
    const msg = { id: 'm1', scope: 'internal', title: 'Hi', body: 'secret wording' };
    const db = {
      promotion: { findUnique: async () => ({ id: 'pr1' }) },
      promotionMessage: {
        create: async () => ({ ...msg }), findUnique: async () => ({ ...msg }),
        update: async ({ data }: { data: Record<string, unknown> }) => ({ ...msg, ...data }),
      },
    };
    const svc = new MessageService(db as never, {} as never, {} as never, {} as never, audit as never);
    const actor = { userId: 'u1', role: 'manager' };
    await svc.create(actor, 'pr1', 'internal', { title: 'Hi', body: 'secret wording' });
    await svc.update(actor, 'm1', { body: 'new secret wording' });
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'create', 'promotion_message', 'm1'], ['u1', 'update', 'promotion_message', 'm1']]);
    expect(rows[1][4]).toMatchObject({ changes: ['body'] });
    expect(json(rows)).not.toContain('secret wording');
  });

  it('a send records the channel and the count, never the recipients', () => {
    const src = read(apiSrc('promotion-message', 'message.service.ts'));
    const line = src.split('\n').find((l) => l.includes("this.audited(actor, 'update', id, { title: msg.title ?? 'Message', channel"))!;
    expect(line).toBeDefined();
    expect(line).not.toMatch(/target/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Visits: contact, follow-ups, photos, report, check-out', () => {
  const visit = (db: Record<string, unknown>) => new VisitService(db as never, { get: () => undefined } as never, {} as never, { emitChange: () => undefined } as never);

  it('setting who was met records the field names on the visit plan - never their phone', async () => {
    const logged: Array<Record<string, unknown>> = [];
    const db = {
      employee: { findUnique: async () => ({ id: 'e1' }) },
      visitCheckin: { findUnique: async () => ({ id: 'c1', employeeId: 'e1', visitPlanId: 'vp1' }), update: async () => ({ id: 'c1' }) },
      auditLog: { create: async (a: { data: Record<string, unknown> }) => { logged.push(a.data); } },
    };
    await visit(db).setContact({ id: 'u1' } as never, 'c1', { contactName: 'Nok', contactPhone: '0812223333' });
    await tick();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ userId: 'u1', action: 'update', entity: 'visit_plan', entityId: 'vp1' });
    expect((logged[0].metadata as { changes: string[] }).changes).toEqual(['contactName', 'contactPhone']);
    expect(json(logged[0])).not.toContain('0812223333');
  });

  it('ticking a follow-up records it on its visit; a database without an audit table still saves the follow-up', async () => {
    const logged: unknown[] = [];
    const task = { id: 'f1', status: 'open', visitPlanId: 'vp1', title: 'Send price list' };
    const base = {
      employee: { findUnique: async () => ({ id: 'e1' }) },
      followUpTask: { findUnique: async () => ({ ...task }), update: async () => ({ ...task, status: 'done' }) },
    };
    await visit({ ...base, auditLog: { create: async (a: { data: unknown }) => { logged.push(a.data); } } }).toggleFollowUp({ id: 'u1' } as never, 'f1');
    await tick();
    expect(logged).toEqual([expect.objectContaining({ entity: 'visit_plan', entityId: 'vp1', metadata: expect.objectContaining({ note: 'follow-up done: Send price list' }) })]);
    // no auditLog delegate at all - the write must still succeed and nothing may escape unhandled
    await expect(visit(base).toggleFollowUp({ id: 'u1' } as never, 'f1')).resolves.toMatchObject({ status: 'done' });
    await tick();
  });

  it('the follow-ups page writes the same row as the visit page', async () => {
    const { rows, audit } = recorder();
    const db = { followUpTask: { findUnique: async () => ({ id: 'f1', visitPlanId: 'vp1', title: 'Call back' }), update: async () => ({ id: 'f1' }) } };
    await new FollowupService(db as never, audit as never).markDone({ id: 'u1' } as never, 'f1');
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'update', 'visit_plan', 'vp1']]);
  });

  it('every previously silent visit write calls auditPlan after the write; photos never carry their URL', () => {
    const src = read(apiSrc('visit', 'visit.service.ts'));
    const body = (name: string) => {
      const at = src.indexOf(`  async ${name}(`);
      return src.slice(at, src.indexOf('\n  }\n', at));
    };
    for (const m of ['updatePlanInfo', 'setCommunication', 'callTextNextAction', 'addWorkPhoto', 'checkout', 'callConfirm', 'setContact', 'createFollowUp', 'toggleFollowUp', 'addPhoto', 'submitReport']) {
      expect(body(m)).toMatch(/this\.auditPlan\(user\.id/);
    }
    for (const m of ['addWorkPhoto', 'addPhoto']) expect(body(m)).not.toMatch(/auditPlan\([^)]*\burl\b/);
    const ctl = read(apiSrc('visit', 'visit.controller.ts'));
    expect(ctl).toMatch(/via: 'reset_all'/);
    expect(ctl).toMatch(/via: 'settle_stuck'/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Legacy onboarding checklist', () => {
  it('ticking an item writes agency_onboarding on the agency, and never resets the Waiting Agency counter', async () => {
    const { rows, audit } = recorder();
    const db = {
      agencyOnboarding: {
        findUnique: async () => ({ agencyId: 'ag1', items: [{ key: 'meet', label: 'Meet', done: false }, { key: 'x', label: 'X', done: false }] }),
        update: async () => ({ agencyId: 'ag1' }),
      },
    };
    await new OnboardingService(db as never, audit as never).toggleItem('ag1', 'meet', true, 'u1');
    await tick();
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(0, 4)).toEqual(['u1', 'update', 'agency_onboarding', 'ag1']);
    expect(rows[0][4]).toMatchObject({ resets: false, after: 'Done' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Assignments: planner, Auto Assign, bulk mapping', () => {
  it('a planner step writes one assignment_plan row AFTER the step succeeded; a refused step writes none', async () => {
    const { rows, audit } = recorder();
    const svc = {
      submit: async () => ({ id: 'ap1' }),
      approve: async () => { throw new Error('Admin only'); },
      delete: async () => ({ id: 'ap1', period: '2026-12', visitPlansDeleted: 4, tasksDeleted: 4, assignmentsReleased: 2 }),
    };
    const ctl = new AssignmentPlanController(svc as never, audit as never);
    const user = { id: 'u1', role: 'admin' } as never;
    await ctl.submit(user, 'ap1', {} as never);
    await expect(ctl.approve(user, 'ap1', {} as never)).rejects.toThrow('Admin only');
    await ctl.delete(user, 'ap1');
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'update', 'assignment_plan', 'ap1'], ['u1', 'delete', 'assignment_plan', 'ap1']]);
    expect(rows[0][4]).toMatchObject({ before: { status: 'draft' }, after: { status: 'pending_approval' } });
    expect(rows[1][4]).toEqual({ period: '2026-12', visitPlansDeleted: 4, tasksDeleted: 4, assignmentsReleased: 2 });
  });

  it('bulk ways of giving an agency a seller write the same per-agency assign rows the single route writes', async () => {
    const { rows, audit } = recorder();
    const db = {
      agency: { findMany: async () => [{ id: 'ag1', name: 'Sun' }] },
      employee: { findMany: async () => [{ id: 'e1', name: 'Kate' }] },
    };
    await auditAssignments(db as never, audit as never, 'u1', 'assign', [{ agencyId: 'ag1', employeeId: 'e1' }], 'bulk_assign');
    expect(rows).toEqual([['u1', 'assign', 'agency', 'ag1', { agencyName: 'Sun', employeeId: 'e1', employeeName: 'Kate', via: 'bulk_assign' }]]);
    // nobody signed in, or nothing moved: no rows
    expect(await auditAssignments(db as never, audit as never, undefined, 'assign', [{ agencyId: 'ag1', employeeId: 'e1' }], 'x')).toBe(0);
  });

  it('Auto Assign records only what CHANGED: an unchanged pair is not a row, a lost agency is an unassign', async () => {
    const { rows, audit } = recorder();
    const db = {
      agencyAssignment: {
        findMany: async () => [{ agencyId: 'ag1', employeeId: 'e1' }, { agencyId: 'ag2', employeeId: 'e9' }],
        updateMany: async () => ({ count: 1 }), createMany: async () => ({ count: 1 }),
      },
      agency: { findMany: async () => [] }, employee: { findMany: async () => [] },
    };
    await new AutoAssignService(db as never, undefined, audit as never).apply({ assignments: [{ agencyId: 'ag1', employeeId: 'e1' }, { agencyId: 'ag2', employeeId: 'e1' }] } as never, 'u1');
    await tick(); await tick();
    expect(rows.map((r) => [r[1], r[3], (r[4] as { employeeId: string }).employeeId])).toEqual(expect.arrayContaining([
      ['unassign', 'ag2', 'e9'], ['assign', 'ag2', 'e1'],
    ]));
    expect(rows).toHaveLength(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Agency Sales (Mango uploads and agent links)', () => {
  it('linking a Mango agent is recorded on the AGENCY; removing an upload on the upload', async () => {
    const { rows, audit } = recorder();
    const db = {
      agency: { findUnique: async () => ({ id: 'ag1', code: 'A1', name: 'Sun' }) },
      agencySaleLink: { upsert: async () => ({}) },
      agencySaleImport: { findUnique: async () => ({ id: 'i1', fileName: 'harmonia.xls', project: 'Harmonia', rowCount: 40 }), delete: async () => ({}), findMany: async () => [] },
    };
    const svc = new AgencySalesService(db as never, audit as never);
    await svc.setLink('AG-77', 'ag1', { id: 'u1', name: 'Kate' } as never);
    jest.spyOn(svc as never as { currentImports: () => Promise<unknown[]> }, 'currentImports').mockResolvedValue([]);
    await svc.removeImport('i1', 'u1');
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'update', 'agency', 'ag1'], ['u1', 'delete', 'agency_sale_import', 'i1']]);
    expect(rows[0][4]).toMatchObject({ note: 'linked Mango agent AG-77' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Marketing materials: POSM items, stock locations, moves', () => {
  it('editing a media item names the changed fields; a location edit too', async () => {
    const { rows, audit } = recorder();
    const db = {
      posmItem: { findUnique: async () => ({ id: 'i1', name: 'Brochure', category: 'print' }), update: async () => ({ id: 'i1' }) },
    };
    await new PosmService(db as never, {} as never, audit as never).updateItem('i1', { category: 'digital' } as never, 'u1');
    const db2 = {
      stockLocation: { findUnique: async () => ({ id: 'l1', name: 'Office', isActive: true }), update: async () => ({ id: 'l1', name: 'Office', isActive: false }) },
    };
    await new InventoryService(db2 as never, {} as never, audit as never).updateLocation({ userId: 'u1', role: 'admin' } as never, 'l1', { isActive: false });
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'update', 'posm_item', 'i1'], ['u1', 'update', 'stock_location', 'l1']]);
    expect(rows[0][4]).toMatchObject({ name: 'Brochure', changes: ['category'], before: { category: 'print' }, after: { category: 'digital' } });
    expect(rows[1][4]).toMatchObject({ changes: ['isActive'], before: { isActive: true }, after: { isActive: false } });
  });

  it('a distribution names the item, the qty and the agency - never the evidence file paths', () => {
    const src = read(apiSrc('distribution', 'distribution.service.ts'));
    const at = src.indexOf("void this.audit?.log(actor.userId, 'update', 'posm_item'");
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, at + 400)).toContain('evidenceFiles: saved.length');
    expect(src.slice(at, at + 400)).not.toMatch(/path/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Calls', () => {
  it('logging a call writes one call_history row - never the numbers or the recording', async () => {
    const { rows, audit } = recorder();
    const db = {
      employee: { findFirst: async () => ({ id: 'e1' }) },
      callHistory: { create: async () => ({ id: 'c1' }) },
    };
    await new CallingService(db as never, {} as never, audit as never).log({ id: 'u1' } as never,
      { agencyId: 'ag1', fromNumber: '0811111111', toNumber: '0822222222', recordingUrl: 'https://x/rec.mp3', status: 'completed' });
    await tick();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([['u1', 'create', 'call_history', 'c1']]);
    expect(json(rows)).not.toMatch(/0811111111|0822222222|rec\.mp3/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('The rest of the area, by source: one row each, fire-and-forget', () => {
  it.each([
    ['advertising/advertising.service.ts', "this.audited(user, 'update', id, r.requestNo, { note: 'opened a task'"],
    ['material-request/material-request.service.ts', "this.audited(actor, 'update', id, r.requestNo, { note: 'opened a task'"],
    ['appointment/appointment.controller.ts', "note: existing ? 'meeting report edited' : 'meeting report added'"],
    ['social/social-post.service.ts', "this.audit.log(userId, 'update', 'social_post', id, {"],
    ['social/social-account.service.ts', "note: 'connection tested'"],
    ['social-center/social-posts.service.ts', "fromCreative: attachmentId"],
    ['integrations/meta/meta-connection.service.ts', "this.audit.log(userId, 'update', 'meta_connection', undefined, { note: 'connection tested', ok: false })"],
    ['integrations/booking/booking-webhook.service.ts', "via: 'reprocess_unmatched'"],
    ['venio/venio.controller.ts', "'venio_import'"],
    ['integration/integration.controller.ts', "'ctn_outbox'"],
    ['scheduling/scheduling.service.ts', "via: 'reschedule'"],
    ['autoassign/autoassign.service.ts', "via: 'yearly_plans'"],
    ['assignment/assignment.service.ts', "via: 'assignment_capacity'"],
  ])('%s', (file, needle) => {
    expect(read(apiSrc(...file.split('/')))).toContain(needle);
  });

  it('the Meta connection test never writes its token into the History row', () => {
    const src = read(apiSrc('integrations', 'meta', 'meta-connection.service.ts'));
    for (const line of src.split('\n').filter((l) => l.includes("'meta_connection', undefined, { note: 'connection tested'"))) {
      expect(line).not.toMatch(/token/i);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('The pages open on what is now written', () => {
  it('maps each module\'s page to its entity', () => {
    const on = (p: string) => pageEntityOf(p)?.entities ?? [];
    expect(on('/agencies')).toEqual(expect.arrayContaining(['agency_lead', 'agency_score', 'agency_sale_import']));
    expect(on('/agency-acquisition')).toEqual(['agency_lead']);
    expect(on('/agency-scores')).toEqual(['agency_score']);
    expect(on('/assignments')).toEqual(['agency', 'assignment_plan']);
    expect(on('/auto-assign')).toEqual(['agency', 'assignment_plan']);
    expect(on('/promotion-messages')).toEqual(['promotion_message']);
    expect(on('/agency-care/promotion-templates')).toContain('promotion_template');
    expect(on('/posm')).toEqual(['posm_item', 'stock_location']);
    expect(on('/inventory')).toEqual(['posm_item', 'stock_location']);
    expect(on('/calls')).toEqual(['call_history']);
    expect(on('/venio')).toEqual(['venio_import']);
    expect(on('/booking-events')).toEqual(['booking_event']);
    expect(on('/ctn-delivery')).toEqual(['ctn_outbox']);
    // negative: a read-only page in the area still opens on All activity
    expect(pageEntityOf('/route')).toBeNull();
  });

  it('entries link to the page where the record lives', () => {
    expect(linkOf('agency_lead', 'l1')).toBe('/agencies?section=acquisition');
    expect(linkOf('agency_score', 's1')).toBe('/agencies?section=scores');
    expect(linkOf('assignment_plan', 'p1')).toBe('/assignments');
    expect(linkOf('promotion_message', 'm1')).toBe('/promotion-messages');
    expect(linkOf('posm_item', 'i1')).toBe('/posm');
    expect(linkOf('call_history', 'c1')).toBe('/calls');
    expect(linkOf('agency_matrix', 'ag1')).toBe('/agencies/ag1');
    expect(linkOf('call_history', null)).toBeNull();
  });
});

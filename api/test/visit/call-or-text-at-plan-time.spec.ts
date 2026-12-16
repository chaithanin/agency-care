import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VisitService } from '../../src/visit/visit.service';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import { CreatePlanDto, UpdatePlanInfoDto } from '../../src/visit/dto/visit.dto';
import { normalisePlanItems } from '../../src/visit/plan-spread.rules';
import { callTextLabel, callTextNoun, callTextState, checkCallOrText } from '../../src/common/call-or-text';
import { feedKindOf, reportHeadline } from '../../src/home/feed-describe.rules';
import { splitSellerActivity } from '../../src/dashboard/seller-activity-split';
import * as webRules from '../../../web/src/utils/callOrText';
import { layoutToRows, rowsMissingCallOrText, rowsToItems } from '../../../web/src/api/planSpread';

/**
 * Call OR text — chosen when the plan is made.
 *
 * Owner, 2026-11-30, over a screenshot of the Home feed ("Phak · Call / Text · Checklist: Price List
 * (1 of 6) · <agency> · Plan date: 1 Dec"): "the report shows 'Call / Text' — cannot be both text
 * and call, need to choose only one: plan to call or called, or plan to text or texted." The owner
 * decided: choose at plan time.
 *
 * What was wrong: a Call / Text plan had no way to say which it was until the rep RECORDED the
 * activity (`communicationType`), so every planned one read "Call / Text". That field cannot hold
 * the intention: its presence completes the call_text step and blocks Cancel Plan.
 *
 * What this proves:
 *  - the words for every state: Plan to call / Plan to text / Called / Texted (with platform) /
 *    Call / Text for an old plan with neither — and a recorded value beats a planned one;
 *  - the API takes only 'call' | 'text', only on a Call / Text plan, and still creates a plan when
 *    the field is omitted (the mobile app and old pages do not send it);
 *  - every path that can create a call_appointment plan passes the choice through to the row, and
 *    no other writer of VisitPlan can create a call_appointment plan at all (the writers are counted);
 *  - the web forms send it, and the recording step pre-selects it;
 *  - the feed's Call filter and the Dashboard's CALL column count a planned call as a call.
 */

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const TPL = { workflowTemplate: 'call_appointment' };

// ── 1. The words ────────────────────────────────────────────────────────────────────────────────
describe('labels — one of the two, planned or done', () => {
  it('planned and not recorded: "Plan to call" / "Plan to text"', () => {
    expect(callTextLabel({ plannedCommunicationType: 'call' })).toBe('Plan to call');
    expect(callTextLabel({ plannedCommunicationType: 'text' })).toBe('Plan to text');
    expect(feedKindOf({ ...TPL, plannedCommunicationType: 'call' })).toEqual({ kind: 'call', label: 'Plan to call', noun: 'Call' });
    expect(feedKindOf({ ...TPL, plannedCommunicationType: 'text' })).toEqual({ kind: 'text', label: 'Plan to text', noun: 'Text' });
  });

  it('recorded: "Called" / "Texted"', () => {
    expect(feedKindOf({ ...TPL, communicationType: 'call' }).label).toBe('Called');
    expect(feedKindOf({ ...TPL, communicationType: 'text' }).label).toBe('Texted');
  });

  it('recorded with a platform: "Called via LINE", "Texted via WhatsApp"; Mobile reads "Called by phone"', () => {
    expect(reportHeadline({ ...TPL, communicationType: 'call', communicationPlatform: 'LINE' })).toBe('Called via LINE');
    expect(reportHeadline({ ...TPL, communicationType: 'call', communicationPlatform: 'Mobile' })).toBe('Called by phone');
    expect(reportHeadline({ ...TPL, communicationType: 'call' })).toBe('Called by phone');
    expect(reportHeadline({ ...TPL, communicationType: 'text', communicationPlatform: 'WhatsApp' })).toBe('Texted via WhatsApp');
    expect(reportHeadline({ ...TPL, communicationType: 'text', communicationPlatform: 'Others', communicationPlatformOther: 'Telegram' })).toBe('Texted via Telegram');
    expect(reportHeadline({ ...TPL, communicationType: 'text' })).toBe('Texted');
  });

  it('a report on a plan whose activity is not recorded yet does NOT say it happened', () => {
    expect(reportHeadline({ ...TPL, plannedCommunicationType: 'call' })).toBe('Plan to call');
    expect(reportHeadline({ ...TPL, plannedCommunicationType: 'text', communicationPlatform: 'LINE' })).toBe('Plan to text');
    expect(reportHeadline({ ...TPL, plannedCommunicationType: 'call' })).not.toMatch(/^Called/);
  });

  it('an old plan with neither stays "Call / Text" — nothing is guessed', () => {
    expect(feedKindOf(TPL)).toEqual({ kind: 'call_text', label: 'Call / Text', noun: 'Call / Text' });
    expect(reportHeadline(TPL)).toBe('Call / Text');
    expect(callTextLabel({})).toBe('Call / Text');
    // junk in either column is "not known", not a third kind
    expect(callTextLabel({ plannedCommunicationType: 'fax', communicationType: '' })).toBe('Call / Text');
  });

  it('what was recorded beats what was planned', () => {
    expect(callTextState({ plannedCommunicationType: 'call', communicationType: 'text' })).toEqual({ kind: 'text', recorded: true });
    expect(feedKindOf({ ...TPL, plannedCommunicationType: 'call', communicationType: 'text', communicationPlatform: 'LINE' }))
      .toEqual({ kind: 'text', label: 'Texted', noun: 'Text' });
    expect(reportHeadline({ ...TPL, plannedCommunicationType: 'text', communicationType: 'call', communicationPlatform: 'LINE' })).toBe('Called via LINE');
    expect(callTextNoun({ plannedCommunicationType: 'text', communicationType: 'call' })).toBe('Call');
  });

  it('a visit is untouched by a stray planned value — the template decides first', () => {
    expect(feedKindOf({ workflowTemplate: 'routine_visit', plannedCommunicationType: 'call' })).toEqual({ kind: 'visit', label: 'Site Visit', noun: 'Site Visit' });
  });

  it('the browser copy of the rules says exactly the same as the server, for every state', () => {
    const states: { communicationType?: string | null; plannedCommunicationType?: string | null }[] = [];
    for (const c of [null, 'call', 'text', 'junk']) for (const p of [null, 'call', 'text', 'junk']) states.push({ communicationType: c, plannedCommunicationType: p });
    for (const s of states) {
      expect(webRules.callTextLabel(s)).toBe(callTextLabel(s));
      expect(webRules.callTextState(s)).toEqual(callTextState(s));
    }
    expect(webRules.preselectCallOrText({ plannedCommunicationType: 'text' })).toBe('text');
    expect(webRules.preselectCallOrText({ plannedCommunicationType: 'text', communicationType: 'call' })).toBe('call');
    expect(webRules.preselectCallOrText({})).toBe('');
  });
});

// ── 2. Where the feed and the Dashboard file a planned call ─────────────────────────────────────
describe('filters and columns count a planned call as a call', () => {
  const HOME = read('api/src/home/home.service.ts');

  it('the feed card kind is call / text before anything is recorded, so the Call and Text filters find it', () => {
    // home.service filters with `p.kind === type` for type call|text
    expect(HOME).toMatch(/p\.kind === type/);
    expect(feedKindOf({ ...TPL, plannedCommunicationType: 'call' }).kind).toBe('call');
    expect(feedKindOf({ ...TPL, plannedCommunicationType: 'text' }).kind).toBe('text');
    expect(feedKindOf(TPL).kind).toBe('call_text'); // negative: an old plan is in neither filter
  });

  it('every feed query that labels a plan selects the planned type (a query selecting fewer falls back to "Call / Text")', () => {
    const selects = HOME.match(/communicationType: true, plannedCommunicationType: true/g) ?? [];
    expect(selects.length).toBe(2);
    expect(HOME).toMatch(/const noun = `\$\{kind\.noun\} plan`/);
  });

  it('Dashboard Seller Performance: a planned-but-unrecorded call is in the CALL column\'s planned figure', () => {
    const split = splitSellerActivity([
      { status: 'pending', ...TPL, actionType: 'call', plannedCommunicationType: 'call', report: null },
    ]);
    expect(split.call).toEqual({ done: 0, planned: 1 });
    expect(split.text).toEqual({ done: 0, planned: 0 });
    expect(split.callTextUnmarked).toEqual({ done: 0, planned: 0 });
    // negative: without the planned type it is unmarked, not a call
    expect(splitSellerActivity([{ status: 'pending', ...TPL, report: null }]).callTextUnmarked.planned).toBe(1);
  });

  it('the dashboard query selects plannedCommunicationType for the seller table', () => {
    const line = read('api/src/dashboard/dashboard.service.ts').split('\n').find((l) => l.includes('Seller table (range-driven, split by kind)'));
    expect(line).toBeDefined();
    expect(line).toMatch(/plannedCommunicationType: true/);
  });
});

// ── 3. The rule the API applies ─────────────────────────────────────────────────────────────────
describe('checkCallOrText — only call | text, only on a Call / Text plan, optional', () => {
  it('accepts call and text on a Call / Text plan', () => {
    expect(checkCallOrText('call', 'call_appointment')).toEqual({ value: 'call' });
    expect(checkCallOrText('text', 'call_appointment')).toEqual({ value: 'text' });
  });
  it('absent is fine and stays null — old clients and the mobile app', () => {
    for (const v of [undefined, null, '']) expect(checkCallOrText(v, 'call_appointment')).toEqual({ value: null });
    expect(checkCallOrText(undefined, 'routine_visit')).toEqual({ value: null });
  });
  it('refuses any other value', () => {
    for (const v of ['both', 'line', 'CALL / TEXT', 1, {}]) expect(checkCallOrText(v, 'call_appointment').error).toMatch(/Choose Call or Text/);
  });
  it('refuses a choice on a plan that is not Call / Text', () => {
    for (const t of ['routine_visit', 'call_followup', null, undefined]) {
      expect(checkCallOrText('call', t).error).toBe('Call or Text can only be chosen for a Call / Text plan');
    }
  });
});

describe('DTO validation', () => {
  const base = { agencyId: 'ag-1', employeeId: 'emp-1', planDate: '2026-12-01' };
  const errs = async (cls: any, body: any) => (await validate(plainToInstance(cls, body))).filter((e) => e.property === 'plannedCommunicationType');

  it('CreatePlanDto takes call / text / nothing, and nothing else', async () => {
    expect(await errs(CreatePlanDto, { ...base, workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' })).toHaveLength(0);
    expect(await errs(CreatePlanDto, { ...base, workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' })).toHaveLength(0);
    expect(await errs(CreatePlanDto, { ...base, workflowTemplate: 'call_appointment' })).toHaveLength(0);
    expect((await errs(CreatePlanDto, { ...base, plannedCommunicationType: 'both' })).length).toBeGreaterThan(0);
    expect((await errs(CreatePlanDto, { ...base, plannedCommunicationType: 'Call' })).length).toBeGreaterThan(0);
  });

  it('UpdatePlanInfoDto takes call / text / nothing, and nothing else', async () => {
    expect(await errs(UpdatePlanInfoDto, { plannedCommunicationType: 'text' })).toHaveLength(0);
    expect(await errs(UpdatePlanInfoDto, {})).toHaveLength(0);
    expect((await errs(UpdatePlanInfoDto, { plannedCommunicationType: 'line' })).length).toBeGreaterThan(0);
  });
});

// ── 4. Every creation path passes it through ────────────────────────────────────────────────────
const MANAGER = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

function visitService(prisma: any): VisitService {
  return new VisitService(prisma, { get: (_k: string, d: any) => d } as any, {} as any, { emitChange: jest.fn() } as any);
}
function visitPrisma() {
  return {
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'ag-1', name: 'Agency One' }) },
    employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', name: 'Sales One', position: 'sales' }) },
    staffSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: {
      create: jest.fn().mockResolvedValue({ id: 'vp-1' }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'vp-1', ...data })),
    },
    auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    agencyActivityMark: { upsert: jest.fn().mockResolvedValue({}) },
  } as any;
}
const BASE = { agencyId: 'ag-1', employeeId: 'emp-1', planDate: '2026-12-01' };

describe('path 1 — POST /visits/plans (VisitService.createPlan)', () => {
  it('single plan: the choice is stored', async () => {
    const prisma = visitPrisma();
    await visitService(prisma).createPlan({ ...BASE, workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' } as any, MANAGER);
    expect(prisma.visitPlan.create.mock.calls[0][0].data.plannedCommunicationType).toBe('text');
  });

  it('recurring plan: every date carries it', async () => {
    const prisma = visitPrisma();
    await visitService(prisma).createPlan({
      ...BASE, workflowTemplate: 'call_appointment', plannedCommunicationType: 'call',
      isRecurring: true, recurringFreq: 'weekly', recurringUntil: '2026-12-15',
    } as any, MANAGER);
    const rows = prisma.visitPlan.createMany.mock.calls[0][0].data;
    expect(rows.length).toBe(3);
    expect(rows.every((r: any) => r.plannedCommunicationType === 'call')).toBe(true);
  });

  // Changed 2026-12-15 (owner: "category must be required", the report showed "Call or text not
  // chosen"): a Call / Text plan without the choice used to be created with the column left alone; now
  // it is refused, before anything is read or written. No client of this endpoint omits it.
  it('omitted on a Call / Text plan: refused with 400, and nothing is written', async () => {
    const prisma = visitPrisma();
    await expect(visitService(prisma).createPlan({ ...BASE, workflowTemplate: 'call_appointment' } as any, MANAGER))
      .rejects.toThrow('Choose Call or Text for a Call / Text plan');
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
    expect(prisma.agency.findUnique).not.toHaveBeenCalled();
  });

  it('refused with 400 on a plan that is not Call / Text — and nothing is written', async () => {
    const prisma = visitPrisma();
    await expect(visitService(prisma).createPlan({ ...BASE, workflowTemplate: 'routine_visit', plannedCommunicationType: 'call' } as any, MANAGER))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(visitService(prisma).createPlan({ ...BASE, plannedCommunicationType: 'call' } as any, MANAGER))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
    expect(prisma.agency.findUnique).not.toHaveBeenCalled();
  });
});

describe('path 2 — POST /visits/plans/bulk with items (Add Plans for Multiple Agencies)', () => {
  it('normalisePlanItems keeps the choice on a Call / Text row', () => {
    const { items, problems } = normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-12-01', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' },
      { agencyId: 'a2', planDate: '2026-12-01', workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' },
      { agencyId: 'a3', planDate: '2026-12-01', workflowTemplate: 'routine_visit' },
    ]);
    expect(problems).toEqual([]);
    expect(items.map((i) => i.plannedCommunicationType)).toEqual(['text', 'call', undefined]);
  });

  // Changed 2026-12-15: a Call / Text row without the choice used to be saved without it.
  it('a Call / Text row without the choice fails the request with the row named', () => {
    expect(normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-12-01', workflowTemplate: 'routine_visit' },
      { agencyId: 'a2', planDate: '2026-12-01', workflowTemplate: 'call_appointment' },
    ]).problems).toEqual(['Row 2: Choose Call or Text for a Call / Text plan']);
  });

  it('a bad value, or a choice on a non-Call / Text row, fails the request with the row named', () => {
    expect(normalisePlanItems([{ agencyId: 'a1', planDate: '2026-12-01', workflowTemplate: 'call_appointment', plannedCommunicationType: 'both' }]).problems[0])
      .toMatch(/^Row 1: Choose Call or Text/);
    expect(normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-12-01' },
      { agencyId: 'a2', planDate: '2026-12-01', workflowTemplate: 'routine_visit', plannedCommunicationType: 'call' },
    ]).problems).toEqual(['Row 1: Choose the category of the plan', 'Row 2: Call or Text can only be chosen for a Call / Text plan']);
  });

  it('bulkCreate writes it on the row', async () => {
    const prisma = visitPrisma();
    await visitService(prisma).bulkCreate({
      agencyIds: [], employeeId: 'emp-1', planDate: '',
      items: [{ agencyId: 'a1', planDate: '2026-12-01', workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' }],
    }, 'u-mgr');
    expect(prisma.visitPlan.createMany.mock.calls[0][0].data[0]).toMatchObject({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' });
  });

  it('bulkCreate refuses a bad row with 400 and writes nothing', async () => {
    const prisma = visitPrisma();
    await expect(visitService(prisma).bulkCreate({
      agencyIds: [], employeeId: 'emp-1', planDate: '',
      items: [{ agencyId: 'a1', planDate: '2026-12-01', workflowTemplate: 'call_appointment', plannedCommunicationType: 'whatsapp' }],
    }, 'u-mgr')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.visitPlan.createMany).not.toHaveBeenCalled();
  });
});

describe('path 3 — PATCH /visits/plans/:id/plan-info (the Call / Text Plan stage edits it)', () => {
  const svcWithPlan = (prisma: any, plan: any) => {
    const svc = visitService(prisma);
    jest.spyOn(svc, 'getPlan').mockResolvedValue(plan);
    return svc;
  };

  it('stores the choice on a Call / Text plan', async () => {
    const prisma = visitPrisma();
    await svcWithPlan(prisma, { id: 'vp-1', ...TPL, agencyId: 'ag-1', employeeId: 'emp-1', planDate: new Date('2026-12-01') })
      .updatePlanInfo(MANAGER, 'vp-1', { plannedCommunicationType: 'text' });
    expect(prisma.visitPlan.update.mock.calls[0][0].data).toEqual({ plannedCommunicationType: 'text' });
  });

  it('leaves it alone when not sent', async () => {
    const prisma = visitPrisma();
    await svcWithPlan(prisma, { id: 'vp-1', ...TPL, agencyId: 'ag-1', employeeId: 'emp-1', planDate: new Date('2026-12-01') })
      .updatePlanInfo(MANAGER, 'vp-1', { note: 'x' });
    expect('plannedCommunicationType' in prisma.visitPlan.update.mock.calls[0][0].data).toBe(false);
  });

  it('refuses it on a Visit Agency plan, before writing', async () => {
    const prisma = visitPrisma();
    await expect(svcWithPlan(prisma, { id: 'vp-1', workflowTemplate: 'routine_visit' }).updatePlanInfo(MANAGER, 'vp-1', { plannedCommunicationType: 'call' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });
});

describe('path 4 — POST /agency-matrix/mark (the Matrix C / P cell template selector)', () => {
  function matrix(prisma: any) {
    const svc = new AgencyMatrixService(prisma, { save: jest.fn() } as any, { emitChange: jest.fn() } as any);
    jest.spyOn(svc as any, 'resolveEmployeeId').mockResolvedValue('emp-1');
    return svc;
  }
  function matrixPrisma() {
    return {
      agency: { findUnique: jest.fn().mockResolvedValue(null) },
      agencyActivityMark: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({ id: 'mk-1' }) },
      visitPlan: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'vp-new' }),
        update: jest.fn().mockResolvedValue({}),
      },
      visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
    } as any;
  }
  const body = (extra: any) => ({ agencyId: 'ag-1', employeeId: 'emp-1', date: '2099-01-15', activityType: 'plan', status: 'planned', ...extra });
  let saved: string | undefined;
  beforeAll(() => { saved = process.env.MATRIX_PLAN_PRECHECK; delete process.env.MATRIX_PLAN_PRECHECK; });
  afterAll(() => { if (saved === undefined) delete process.env.MATRIX_PLAN_PRECHECK; else process.env.MATRIX_PLAN_PRECHECK = saved; });

  it('creates the Call / Text plan with the choice on it (in the C column: actionType call)', async () => {
    const prisma = matrixPrisma();
    await (matrix(prisma) as any).upsertMark(MANAGER, body({ ...TPL, plannedCommunicationType: 'text' }));
    expect(prisma.visitPlan.create.mock.calls[0][0].data).toMatchObject({ actionType: 'call', ...TPL, plannedCommunicationType: 'text' });
  });

  it('a second pick on the same day\'s Call / Text plan updates the choice', async () => {
    const prisma = matrixPrisma();
    prisma.visitPlan.findFirst.mockResolvedValue({ id: 'vp-old', ...TPL });
    await (matrix(prisma) as any).upsertMark(MANAGER, body({ ...TPL, plannedCommunicationType: 'call' }));
    expect(prisma.visitPlan.update.mock.calls[0][0].data.plannedCommunicationType).toBe('call');
  });

  // Changed 2026-12-15: a Call / Text template without the choice used to make a plan with null. The
  // Matrix's selector always sends it, so it is refused now. A mark with NO template (a letter mark)
  // is not affected by this rule.
  it('omitted with the Call / Text template: refused before the mark is written', async () => {
    const prisma = matrixPrisma();
    await expect((matrix(prisma) as any).upsertMark(MANAGER, body({ ...TPL }))).rejects.toThrow('Choose Call or Text for a Call / Text plan');
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
  });

  it('refuses a bad value, or a choice without the Call / Text template, before the mark is written', async () => {
    for (const extra of [{ ...TPL, plannedCommunicationType: 'both' }, { workflowTemplate: 'routine_visit', plannedCommunicationType: 'call' }]) {
      const prisma = matrixPrisma();
      await expect((matrix(prisma) as any).upsertMark(MANAGER, body(extra))).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
      expect(prisma.visitPlan.create).not.toHaveBeenCalled();
    }
  });
});

describe('count the writers — no other VisitPlan writer can create a call_appointment plan', () => {
  /**
   * Every `visitPlan.create(` / `visitPlan.createMany(` in api/src, and why it is or is not a path
   * that needs the choice. A NEW writer makes this fail until somebody decides which list it is in.
   */
  const CARRIES_IT: Record<string, number> = {
    'agency-matrix/agency-matrix.service.ts': 1,   // syncVisitPlan — the Matrix template selector
    'visit/visit.service.ts': 3,                    // createPlan single + recurring, bulkCreate items, (+ below)
    'seller-follow-up/seller-follow-up.service.ts': 1, // the next step of a report says call or text (followUpPlanShape)
  };
  const CANNOT_BE_CALL_TEXT = [
    'assignment-plan/assignment-plan.service.ts',  // monthly plans from assignments — no workflowTemplate
    'autoassign/autoassign.service.ts',            // auto-assign — actionType 'visit'
    'scheduling/scheduling.service.ts',            // switched-off AI auto-plan — no template
  ];
  const files: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (p.endsWith('.ts') && !p.endsWith('.spec.ts')) files.push(p);
  });
  walk(path.join(ROOT, 'api', 'src'));
  const writers = new Map<string, number>();
  for (const f of files) {
    const n = (fs.readFileSync(f, 'utf8').match(/visitPlan\.create(Many)?\(/g) ?? []).length;
    if (n) writers.set(path.relative(path.join(ROOT, 'api', 'src'), f).split(path.sep).join('/'), n);
  }

  it('the writers are exactly the known ones', () => {
    expect(new Set(writers.keys())).toEqual(new Set([...Object.keys(CARRIES_IT), ...CANNOT_BE_CALL_TEXT]));
  });

  // Changed 2026-12-15: the old one-day bulk shape is refused (no category), so its write is gone; and
  // the call-confirm "rescheduled" copy now keeps the original's category AND its Call or Text, so it
  // is a Call / Text plan only when the original was one, with the same choice.
  it('visit.service.ts: 3 call_appointment-capable writes carry the field; the call-confirm reschedule copies the original\'s', () => {
    const src = read('api/src/visit/visit.service.ts');
    // createPlan single + recurring share baseData, which carries it
    expect(src).toMatch(/\.\.\.\(callOrText\.value \? \{ plannedCommunicationType: callOrText\.value \} : \{\}\),\n    \};/);
    expect(src).toMatch(/\.\.\.\(i\.plannedCommunicationType \? \{ plannedCommunicationType: i\.plannedCommunicationType \} : \{\}\)/);
    expect(src).not.toContain('data: dto.agencyIds.map(');
    const confirm = src.slice(src.indexOf('const newPlan = await this.prisma.visitPlan.create('), src.indexOf('rescheduledPlanId = newPlan.id'));
    expect(confirm).toMatch(/workflowTemplate: plan\.workflowTemplate,\s*plannedCommunicationType: plan\.plannedCommunicationType,/);
    expect(writers.get('visit/visit.service.ts')).toBe(4);
  });

  it('the writers that cannot make a Call / Text plan really set no workflowTemplate', () => {
    for (const f of CANNOT_BE_CALL_TEXT) {
      const src = read(`api/src/${f}`);
      expect(src).not.toMatch(/call_appointment/);
    }
  });
});

// ── 5. The web forms ────────────────────────────────────────────────────────────────────────────
describe('web — every form that makes or edits a Call / Text plan asks, and the recording step pre-selects', () => {
  const MATRIX = read('web/src/pages/AgencyMatrixPage.tsx');
  const PLANS = read('web/src/pages/PlansPage.tsx');
  const REVIEW = read('web/src/components/PlanSpreadReview.tsx');
  const DETAIL = read('web/src/pages/VisitDetailPage.tsx');

  it('Matrix template selector: asks when Call / Text is picked, cannot Proceed without it, sends it', () => {
    expect(MATRIX).toMatch(/needsCallOrText && \(\s*<CallOrTextChoice/);
    expect(MATRIX).toMatch(/disabled=\{saving \|\| !selectedTemplate \|\| \(needsCallOrText && !callOrText\)\}/);
    expect(MATRIX).toMatch(/fd\.append\('plannedCommunicationType', callOrText\)/);
  });

  it('Add Plans for Multiple Agencies: a default on step one, per row on review, Create held while any is missing', () => {
    expect(PLANS).toMatch(/bulkPlan\.category === CALL_TEXT_TEMPLATE && \(\s*<CallOrTextChoice/);
    expect(PLANS).toMatch(/callOrText: bulkPlan\.callOrText/);
    expect(PLANS).toMatch(/rowsMissingCallOrText\(bulkRows\)\.length > 0/);
    expect(REVIEW).toMatch(/r\.category === CALL_TEXT_TEMPLATE && \(\s*<CallOrTextChoice/);
  });

  it('rowsToItems sends the choice only with a Call / Text row; a missing one is caught', () => {
    const layout = { days: [{ day: '2026-12-01', agencyIds: ['a1', 'a2'] }], skipped: [], total: 2 };
    const rows = layoutToRows(layout, { category: 'call_appointment', callOrText: 'text' });
    rows[1] = { ...rows[1], category: 'routine_visit' };
    expect(rowsToItems(rows)).toEqual([
      { agencyId: 'a1', planDate: '2026-12-01', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' },
      { agencyId: 'a2', planDate: '2026-12-01', workflowTemplate: 'routine_visit' },
    ]);
    expect(rowsMissingCallOrText(rows)).toHaveLength(0);
    const blank = layoutToRows(layout, { category: 'call_appointment' });
    expect(rowsMissingCallOrText(blank)).toHaveLength(2);
    expect(rowsMissingCallOrText(blank.map((r) => ({ ...r, duplicate: true })))).toHaveLength(0); // skipped rows do not block
  });

  it('the Call / Text Plan stage asks (an old plan has none) and saves it with plan-info', () => {
    expect(DETAIL).toMatch(/proceedLabel="Proceed to Call \/ Text" askCallOrText \/>/);
    expect(DETAIL).toMatch(/\.\.\.\(askCallOrText && callOrText \? \{ plannedCommunicationType: callOrText \} : \{\}\)/);
    expect(DETAIL).toMatch(/\(!askCallOrText \|\| !!callOrText\)/);
  });

  it('recording the result pre-selects the planned type and still lets the rep change it', () => {
    const stage = DETAIL.slice(DETAIL.indexOf('function CallTextStage('), DETAIL.indexOf('const record = async'));
    expect(stage).toMatch(/const planned = preselectCallOrText\(plan\);/);
    expect(stage).toMatch(/useState<'call' \| 'text' \| ''>\(planned\)/);
    expect(DETAIL).toMatch(/onClick=\{\(\) => \{ setType\('text'\); setPlatform\(''\); \}\}/);
  });

  it('My Day says "Texted" for a done text, not "Called" for both', () => {
    const myDay = read('web/src/pages/MyDayPage.tsx');
    expect(myDay).toMatch(/callTextState\(v\)\.kind === 'text' \? t\('my\.textedSt'\) : t\('my\.calledSt'\)/);
    expect(read('web/src/i18n.tsx')).toMatch(/'my\.textedSt': 'Texted'/);
    expect(read('api/src/scheduling/scheduling.service.ts')).toMatch(/plannedCommunicationType: p\.plannedCommunicationType \?\? null/);
  });

  it('the Matrix legend letter stays "C"', () => {
    // The Matrix's letters and colours moved to utils/matrixActivity.ts on 2026-12-15, so the Activity
    // Calendar paints with the same table; the page reads it from there.
    expect(MATRIX).toContain("import { MATRIX_META, MATRIX_TYPES, type MatrixActType } from '../utils/matrixActivity';");
    expect(read('web/src/utils/matrixActivity.ts')).toMatch(/call:\s+\{ code: 'C', label: 'Call \/ Text'/);
  });
});

describe('schema and migration', () => {
  it('the column is additive, nullable, and separate from communicationType', () => {
    expect(read('api/prisma/schema.prisma')).toMatch(/plannedCommunicationType\s+String\?\s+@map\("planned_communication_type"\)/);
    expect(read('api/src/prisma/prisma.service.ts')).toContain('ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "planned_communication_type" TEXT');
    // the workflow step still keys off what was RECORDED only — a plan-time choice completes nothing
    expect(read('api/src/visit/visit-workflow.service.ts')).toMatch(/call_text: !!p\.communicationType,/);
  });
});

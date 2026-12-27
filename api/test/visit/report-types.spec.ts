import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  REPORT_ONLY_KEYS, REPORT_ONLY_TYPES, actionForType, planTypeLabel, planTypeWhere, reportVisitType,
} from '../../src/common/report-types';
import { activityKindOf, activityLabel } from '../../src/common/activity-label';
import { NOT_PHYSICAL_TEMPLATES, isCallTextDone, isCompletedActivity, isPhysicalVisitDone, notReportOnlyWhere } from '../../src/common/reporting-metrics';
import {
  VisitWorkflowService, WORKFLOW_TEMPLATES, communicationFor, hasShortReport, isReportGatedTemplate, requiresOutcome, shouldFinalise, stepStates,
} from '../../src/visit/visit-workflow.service';
import { VisitService } from '../../src/visit/visit.service';
import {
  ASKS_APPOINTMENT, REPORT_TYPES, TEMPLATE_FILTERS, isReportOnly, officeVisitAnswers, planReportType, planTypeLabel as webPlanTypeLabel,
} from '../../../web/src/utils/reportTypes';

/**
 * Owner, 2026-12-08, on the Template dropdown of a completed Call / Text and on Add Visit's Visit Type:
 * "need to fix type of report ... to be or call or text or new customer by agency, we visit the agency
 * office, or old customer, agency visit, orientation, new agency". Then, the same day: "don't put
 * together call / text, split it ... or we call or call us, text them, text us".
 */

type Row = Record<string, any>;

describe('the ten types', () => {
  it('are the ones asked for, in that order', () => {
    expect(REPORT_TYPES.map((t) => t.label)).toEqual([
      'Call Agency', 'Text Agency', 'Agency Called Us', 'Agency Texted Us', 'New Customer by Agency',
      'We Visit the Agency Office', 'Old Customer', 'Agency Visits Us', 'Orientation', 'New Agency',
    ]);
    expect(new Set(REPORT_TYPES.map((t) => t.key)).size).toBe(10);
  });

  it('every one is a template the server accepts, and the two sides use the same words', () => {
    for (const t of REPORT_TYPES) {
      expect(Object.keys(WORKFLOW_TEMPLATES)).toContain(t.template);
      const plan = { workflowTemplate: t.template, communicationType: t.callOrText ?? null };
      expect(planTypeLabel(plan)).toBe(t.label);
      expect(webPlanTypeLabel(plan)).toBe(t.label);
      expect(planReportType(plan)?.key).toBe(t.key);
    }
    expect(REPORT_TYPES.filter((t) => isReportOnly(t.template)).map((t) => t.template).sort()).toEqual([...REPORT_ONLY_KEYS].sort());
  });

  it('what was recorded beats what was planned, and neither is guessed', () => {
    const both = { workflowTemplate: 'call_appointment', communicationType: 'text', plannedCommunicationType: 'call' };
    expect(planTypeLabel(both)).toBe('Text Agency');
    expect(webPlanTypeLabel(both)).toBe('Text Agency');
    expect(webPlanTypeLabel({ workflowTemplate: 'call_appointment' })).toBe('Call / Text');
    expect(planTypeLabel({ workflowTemplate: 'call_appointment' })).toBe('Call / Text');
    expect(planReportType({ workflowTemplate: 'call_appointment' })).toBeNull();
    // an earlier template, or no template at all, is not one of the ten
    expect(planTypeLabel({ workflowTemplate: 'onboarding' })).toBeNull();
    expect(webPlanTypeLabel({ workflowTemplate: 'onboarding' })).toBe('');
    expect(webPlanTypeLabel({})).toBe('');
  });

  it('the Matrix planner still offers only what can be planned', () => {
    const svc = new VisitWorkflowService({} as never, {} as never, {} as never, {} as never, {} as never);
    const offered = svc.listTemplates().map((t) => t.key);
    expect(offered).toHaveLength(6);
    expect(offered.filter((k) => (REPORT_ONLY_KEYS as string[]).includes(k))).toEqual([]);
  });

  it('a filter on the template has every template of the eight once', () => {
    expect(TEMPLATE_FILTERS.map((f) => f.value).sort()).toEqual([...new Set(REPORT_TYPES.map((t) => t.template))].sort());
  });
});

describe('a report-only type is counted as what it is', () => {
  const done = (workflowTemplate: string | null, over: Row = {}): Row => ({ status: 'done', workflowTemplate, actionType: 'call', ...over });

  it('never as a visit we made, and never as a call', () => {
    for (const key of REPORT_ONLY_KEYS) {
      expect(isPhysicalVisitDone(done(key) as never)).toBe(false);
      expect(isCallTextDone(done(key) as never)).toBe(false);
      expect(isCompletedActivity(done(key) as never)).toBe(true); // it is still work that was done
      expect(NOT_PHYSICAL_TEMPLATES).toContain(key);
    }
    // controls: a real visit, and a plan from before templates existed
    expect(isPhysicalVisitDone(done('routine_visit') as never)).toBe(true);
    expect(isPhysicalVisitDone(done(null, { actionType: null }) as never)).toBe(true);
    expect(isPhysicalVisitDone(done(null, { actionType: 'visit' }) as never)).toBe(true);
    // 2026-12-27 ("Every keyed activity, its topic"): with no template the action says what it was - a
    // Matrix C tick's plan is a call, not a visit we made
    expect(isPhysicalVisitDone(done(null) as never)).toBe(false);
  });

  it('the kind comes from the type, whatever the action says, and the label is the one filed', () => {
    for (const key of REPORT_ONLY_KEYS) {
      expect(activityKindOf({ workflowTemplate: key, actionType: 'call' } as never)).toBe(REPORT_ONLY_TYPES[key].kind);
      expect(activityLabel({ workflowTemplate: key, actionType: 'call' } as never)).toBe(REPORT_ONLY_TYPES[key].label);
    }
  });

  it('a Matrix letter follows the type; a purpose somebody wrote does not change', () => {
    expect(actionForType('agency_visits_us', 'call')).toBe('visit_us');
    expect(actionForType('new_customer_by_agency', null)).toBe('bring_customer');
    expect(actionForType('call_appointment', 'visit')).toBe('call');
    expect(actionForType('routine_visit', 'call')).toBe('visit');
    expect(actionForType('old_customer', 'Follow-up Deposit')).toBe('Follow-up Deposit');
  });
});

describe('what counted every plan before these types still counts the same plans', () => {
  it('leaves the report-only types out and keeps the plans with no template', () => {
    expect(notReportOnlyWhere()).toEqual({ OR: [{ workflowTemplate: { notIn: REPORT_ONLY_KEYS } }, { workflowTemplate: null }] });
  });

  const src = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf8');
  // agency-scores.controller.ts left this list on 2026-12-10: the Scores page no longer counts plans
  // itself - it reads the Master Agency figures (agency-master.rules), which count physical visits.
  // 2026-12-27 (owner: "Every keyed activity, its topic"): these counts are VISITS, so they now count
  // what is keyed as a visit (physicalVisitWhere / keyedAsWhere(['visit']), the Seller Report's rule),
  // which leaves the report-only types out by itself - and a call or a Matrix C / U / B tick too.
  it.each([
    ['notification/notification.service.ts', 6], ['agency/agency.service.ts', 3], ['agency/agency-score.service.ts', 2],
    ['home/home.service.ts', 2],
  ])('%s counts visits by the keyed topic in each of its %i counts', (file, n) => {
    expect(src(file).match(/notReportOnlyWhere\(\)/g)).toBeNull();
    expect((src(file).match(/physicalVisitWhere\(\)|keyedAsWhere\(\['visit'\]\)/g) ?? []).length).toBeGreaterThanOrEqual(n);
  });
});

describe('a visit page reads its workflow once', () => {
  it('the panel does not depend on the function the page hands it', () => {
    const panel = readFileSync(join(__dirname, '../../../web/src/components/VisitWorkflowPanel.tsx'), 'utf8');
    expect(panel).not.toMatch(/\[[^\]]*onChanged[^\]]*\]\)/);
  });
});

describe('Plan, Report, Next Action', () => {
  const plan = (over: Row = {}): Row => ({ status: 'pending', workflowTemplate: 'old_customer', actionType: 'other', purpose: [], ...over });
  const report = { summary: 'Came about the transfer', conversation: 'Sends the papers on Friday' };

  it('has three steps, no check-in, no Outcome, and the short report', () => {
    for (const key of REPORT_ONLY_KEYS) {
      const p = plan({ workflowTemplate: key });
      expect(stepStates(p as never, false).map((s) => s.key)).toEqual(['plan', 'report', 'next_action']);
      expect(isReportGatedTemplate(p as never)).toBe(true);
      expect(hasShortReport(p as never)).toBe(true);
      expect(requiresOutcome(p as never)).toBe(false);
    }
  });

  it('is finished by its report and its next action, in either order, with no conversation log', () => {
    expect(shouldFinalise(plan() as never, false)).toBe(false);
    expect(shouldFinalise(plan({ report }) as never, false)).toBe(false);
    expect(shouldFinalise(plan({ nextActionType: 'call_again' }) as never, true)).toBe(false);
    expect(shouldFinalise(plan({ report, nextActionType: 'call_again' }) as never, false)).toBe(true);
    // only a live plan is finished
    expect(shouldFinalise(plan({ report, nextActionType: 'call_again', status: 'cancelled' }) as never, false)).toBe(false);
  });
});

describe('choosing Call or Text', () => {
  it('is the intention before the work, and corrects the record after it', () => {
    expect(communicationFor({ status: 'pending' }, 'text')).toEqual({ plannedCommunicationType: 'text' });
    expect(communicationFor({ status: 'pending', communicationType: 'call', communicationPlatform: 'LINE' }, 'text'))
      .toEqual({ communicationType: 'text' });
    // a phone call is "Mobile", a phone text is "SMS": neither list has the other
    expect(communicationFor({ status: 'done', communicationType: 'call', communicationPlatform: 'Mobile' }, 'text'))
      .toEqual({ communicationType: 'text', communicationPlatform: 'SMS' });
    expect(communicationFor({ status: 'done', communicationType: 'text', communicationPlatform: 'SMS' }, 'call'))
      .toEqual({ communicationType: 'call', communicationPlatform: 'Mobile' });
    // a finished plan of another type, corrected to Call: the record, or the step would stay open for good
    expect(communicationFor({ status: 'done' }, 'call')).toEqual({ communicationType: 'call' });
  });
});

describe('changing the type of a report', () => {
  const MGR = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
  function make(plan: Row, opts: { report?: Row | null; history?: Row[]; open?: boolean } = {}) {
    const audit = { log: jest.fn() };
    const prisma = {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue(plan) },
      visitReport: {
        findUnique: jest.fn().mockResolvedValue(opts.report === undefined ? { visitType: 'visit_agency' } : opts.report),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      visitCheckin: { findFirst: jest.fn().mockResolvedValue(opts.open ? { id: 'c1' } : null) },
      auditLog: { findMany: jest.fn().mockResolvedValue((opts.history ?? []).map((metadata) => ({ metadata }))) },
    };
    const svc = new VisitWorkflowService(prisma as never, audit as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
    (svc as unknown as Row).settleAndProgress = jest.fn().mockResolvedValue({ ok: true });
    const data = () => prisma.visitPlan.update.mock.calls[0][0].data as Row;
    return { svc, prisma, audit, data };
  }
  const called = { id: 'vp', status: 'done', workflowTemplate: 'call_appointment', actionType: 'call', communicationType: 'call', communicationPlatform: 'Mobile' };

  it('the screenshot: a completed call that was really a customer an agency brought', async () => {
    const { svc, prisma, audit, data } = make(called);
    await svc.setTemplate(MGR, 'vp', 'new_customer_by_agency');
    expect(data()).toMatchObject({ workflowTemplate: 'new_customer_by_agency', actionType: 'bring_customer' });
    expect(data()).not.toHaveProperty('communicationType'); // the call that was recorded stays on the plan
    expect(prisma.visitReport.updateMany).toHaveBeenCalledWith({ where: { visitPlanId: 'vp' }, data: { visitType: 'agency_brings_client' } });
    expect(audit.log.mock.calls[0][4]).toMatchObject({
      previousTemplate: 'call_appointment', previousActionType: 'call', previousVisitType: 'visit_agency',
    });
  });

  const brought = { ...called, workflowTemplate: 'new_customer_by_agency', actionType: 'bring_customer' };
  const flagged = { report: { visitType: 'agency_brings_client' } };
  it('corrected back, its report says again what it said before', async () => {
    const { svc, prisma } = make(brought, {
      ...flagged, history: [{ note: 'report saved' }, { workflowTemplate: 'new_customer_by_agency', previousVisitType: 'visit_agency' }],
    });
    await svc.setTemplate(MGR, 'vp', 'call_appointment', 'call');
    expect(prisma.visitReport.updateMany).toHaveBeenCalledWith({ where: { visitPlanId: 'vp' }, data: { visitType: 'visit_agency' } });
  });

  it('with nothing kept from before, it stops saying the agency brought somebody', async () => {
    const { svc, prisma } = make(brought, flagged);
    await svc.setTemplate(MGR, 'vp', 'call_appointment', 'call');
    expect(prisma.visitReport.updateMany).toHaveBeenCalledWith({ where: { visitPlanId: 'vp' }, data: { visitType: null } });
  });

  it('a report that said "agency brings client" and is really an Orientation stops counting as one', async () => {
    const { svc, prisma } = make(called, flagged);
    await svc.setTemplate(MGR, 'vp', 'orientation');
    expect(prisma.visitReport.updateMany).toHaveBeenCalledWith({ where: { visitPlanId: 'vp' }, data: { visitType: null } });
  });

  it('Call and We Visit leave that answer alone: it is the salesperson’s own', async () => {
    const { svc, prisma } = make(called, flagged);
    await svc.setTemplate(MGR, 'vp', 'routine_visit');
    expect(prisma.visitReport.updateMany).not.toHaveBeenCalled();
  });

  it('a visit still checked in is checked out first: the new type has no button for it', async () => {
    const { svc, prisma } = make({ ...called, workflowTemplate: 'routine_visit' }, { open: true });
    await expect(svc.setTemplate(MGR, 'vp', 'orientation')).rejects.toThrow(/Check out first/);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
    await svc.setTemplate(MGR, 'vp', 'call_appointment', 'call');
    expect(prisma.visitPlan.update).toHaveBeenCalledTimes(1);
  });

  it('every other change leaves the report alone', async () => {
    const { svc, prisma } = make(called);
    await svc.setTemplate(MGR, 'vp', 'old_customer');
    expect(prisma.visitReport.updateMany).not.toHaveBeenCalled();
  });

  it('Call to Text is a change of its own, and the audit keeps what it was', async () => {
    const { svc, audit, data } = make(called);
    await svc.setTemplate(MGR, 'vp', 'call_appointment', 'text');
    expect(data()).toMatchObject({ workflowTemplate: 'call_appointment', communicationType: 'text', communicationPlatform: 'SMS' });
    expect(audit.log.mock.calls[0][4]).toMatchObject({ callOrText: 'text', previousCallOrText: 'call' });
  });

  it('refuses a type that does not exist, a third way to communicate, and Call on something else', async () => {
    const { svc, prisma } = make(called);
    await expect(svc.setTemplate(MGR, 'vp', 'toString')).rejects.toThrow(/Invalid template/);
    await expect(svc.setTemplate(MGR, 'vp', 'call_appointment', 'fax')).rejects.toThrow(/Call or Text/);
    await expect(svc.setTemplate(MGR, 'vp', 'old_customer', 'call')).rejects.toThrow(/Call or Text/);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  it('only New Customer by Agency writes the brought-a-customer flag', () => {
    expect(reportVisitType('new_customer_by_agency')).toBe('agency_brings_client');
    expect(reportVisitType('old_customer', 'agency_brings_client')).toBeNull();
    expect(reportVisitType('old_customer', 'visit_agency')).toBeUndefined();
  });
});

describe('saving the report of a report-only type', () => {
  function make(template: string, report: Row | null = null) {
    const upsert = jest.fn().mockResolvedValue({ id: 'r1' });
    const svc = Object.create(VisitService.prototype) as VisitService;
    Object.assign(svc, {
      prisma: { visitReport: { upsert }, visitPlan: { findUnique: jest.fn().mockResolvedValue(null) } },
      logger: { warn: jest.fn() },
      getPlan: jest.fn().mockResolvedValue({ id: 'vp', employeeId: 'e1', workflowTemplate: template, report }),
      auditPlan: jest.fn(),
    });
    return { svc, upsert };
  }
  const MGR = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;

  it('needs the summary and the result, and nobody has to be named', async () => {
    const { svc, upsert } = make('orientation');
    await expect(svc.submitReport(MGR, 'vp', { purposes: [], summary: 'Presented' } as never)).rejects.toMatchObject({
      response: { code: 'REPORT_INCOMPLETE', missing: ['Result / Next Action'] },
    });
    expect(upsert).not.toHaveBeenCalled();
    await svc.submitReport(MGR, 'vp', { purposes: [], summary: 'Presented', conversation: 'Two agents interested' } as never);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('a New Customer by Agency counts as brought everywhere that reads the report', async () => {
    const { svc, upsert } = make('new_customer_by_agency');
    await svc.submitReport(MGR, 'vp', { purposes: [], summary: 'a', conversation: 'b' } as never);
    expect(upsert.mock.calls[0][0].create.visitType).toBe('agency_brings_client');
  });

  it('saving an Old Customer report clears the flag an earlier type left on it', async () => {
    const { svc, upsert } = make('old_customer', { visitType: 'agency_brings_client' });
    await svc.submitReport(MGR, 'vp', { purposes: [], summary: 'a', conversation: 'b' } as never);
    expect(upsert.mock.calls[0][0].update.visitType).toBeNull();
  });
});

describe('Add Visit: who came to us, in the words of the Office Visit form', () => {
  it('a call, a message or our own visit is never an office visit', () => {
    for (const t of REPORT_TYPES) expect(officeVisitAnswers(t.key, 'with') === null).toBe(!!t.asActivity);
    expect(REPORT_TYPES.filter((t) => t.asActivity).map((t) => t.key)).toEqual(['call', 'text', 'agency_called_us', 'agency_texted_us', 'we_visit']);
  });

  it('with or without an appointment is asked exactly where it changes the answer', () => {
    for (const t of REPORT_TYPES.filter((x) => !x.asActivity)) {
      const differs = officeVisitAnswers(t.key, 'with')!.purpose !== officeVisitAnswers(t.key, 'without')!.purpose;
      expect(differs).toBe(ASKS_APPOINTMENT.includes(t.key));
    }
    expect(officeVisitAnswers('orientation', 'without')).toEqual({ purpose: 'agency_no_appointment,orientation', broughtCustomer: 'no' });
  });
});

describe('the Visits filter asks the plans too', () => {
  it('Call, Text and We Visit are plans; the older types are not', () => {
    expect(planTypeWhere('we_visit')).toEqual({ workflowTemplate: 'routine_visit' });
    expect(planTypeWhere('text')).toEqual({
      workflowTemplate: 'call_appointment',
      OR: [{ communicationType: 'text' }, { communicationType: null, plannedCommunicationType: 'text' }],
    });
    expect(planTypeWhere('agency_visit')).toEqual({ workflowTemplate: 'agency_visits_us' });
    expect(planTypeWhere('old_customer')).toEqual({ workflowTemplate: 'old_customer' });
    for (const t of ['site_visit', 'customer_visit', 'other']) expect(planTypeWhere(t)).toBeNull();
    for (const t of REPORT_TYPES) expect(planTypeWhere(t.key)).not.toBeNull();
  });
});

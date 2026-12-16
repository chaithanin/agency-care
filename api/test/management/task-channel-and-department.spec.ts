import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import {
  ACTIVITY_CHANNELS, CHANNEL_LABEL, CHANNEL_NOT_RECORDED, channelOfKind, channelOfRecord, channelText, readChannel,
} from '../../src/common/activity-channel';
import { departmentForNewTask, departmentWhere } from '../../src/task/task-department.rules';
import { ManagementService } from '../../src/management/management.service';
import { CreateTaskDto } from '../../src/task/dto/task.dto';
import * as web from '../../../web/src/utils/activityChannel';

/**
 * #29 (owner, 2026-12-15): "Every activity should show its channel (message, call, meet), and the
 * channel is required when reporting." #30: a department on a task, and a filter by it.
 */
const src = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');

describe('the channel of an activity', () => {
  it('is one of three, and the browser has the same keys and words', () => {
    expect(ACTIVITY_CHANNELS).toEqual(['message', 'call', 'meet']);
    expect([...web.ACTIVITY_CHANNELS]).toEqual([...ACTIVITY_CHANNELS]);
    expect(web.CHANNEL_LABEL).toEqual(CHANNEL_LABEL);
    expect(web.CHANNEL_NOT_RECORDED).toBe(CHANNEL_NOT_RECORDED);
  });

  it('reads what a form sends: nothing, cleared, one of the three, or a refusal', () => {
    expect(readChannel(undefined)).toEqual({});
    expect(readChannel(null)).toEqual({ channel: null });
    expect(readChannel('')).toEqual({ channel: null });
    expect(readChannel('call')).toEqual({ channel: 'call' });
    expect(readChannel('fax').error).toMatch(/message, call or meet/);
    expect(readChannel(3).error).toBeTruthy();
  });

  it('an older record without one reads "Not recorded" - nothing is guessed for it', () => {
    expect([channelText('meet'), channelText(null), channelText('nonsense')]).toEqual(['Meet', 'Not recorded', 'Not recorded']);
    expect(web.channelText(null)).toBe('Not recorded');
    // the "General Note · conversation" card: a note written with no channel
    expect(channelOfRecord({ note: 'hi' })).toBeNull();
    expect(channelOfRecord({ note: 'hi', channel: 'message' })).toBe('message');
    // the older free-text channel of a note, when it plainly names one
    expect(['Call', 'Email', 'SMS', 'Social', 'Other'].map((w) => channelOfRecord({ conversationType: w }))).toEqual(['call', 'message', 'message', 'message', null]);
    expect(['Call', 'Email', 'Other'].map((w) => web.channelOfRecord({ conversationType: w }))).toEqual(['call', 'message', null]);
  });

  it('a visit plan says it by its kind; an appointment is a meeting', () => {
    expect(['call', 'text', 'line', 'visit', 'visit_us', 'bring_customer', 'event', 'other', 'plan', 'call_text'].map(channelOfKind))
      .toEqual(['call', 'message', 'message', 'meet', 'meet', 'meet', 'meet', null, null, null]);
    expect(web.channelOfPlan({ workflowTemplate: 'call_appointment', communicationType: 'text' })).toBe('message');
    expect(web.channelOfPlan({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' })).toBe('call');
    expect(web.channelOfPlan({ workflowTemplate: 'call_appointment' })).toBeNull();
    expect(web.channelOfPlan({ workflowTemplate: 'line_followup' })).toBe('message');
    expect(web.channelOfPlan({ workflowTemplate: 'routine_visit' })).toBe('meet');
    expect(web.channelOfPlan({ workflowTemplate: 'something_new' })).toBeNull();
  });
});

/** A management task with just what saveReport and submit read. */
function mgmt(task: Record<string, any>) {
  const updates: Record<string, any>[] = [];
  const svc = Object.create(ManagementService.prototype) as ManagementService;
  Object.assign(svc, {
    prisma: {
      task: { update: async (a: any) => { updates.push(a.data); Object.assign(task, a.data); return { ...task }; } },
      employee: { findUnique: async () => ({ name: 'Ann' }) },
    },
    notify: { createInAppFor: async () => undefined },
  });
  Object.assign(svc as any, {
    load: async () => task,
    assertTaskAccess: async () => undefined,
    audited: () => undefined,
    viaRecord: async () => null,
    approversOf: async () => [],
    synced: async (t: unknown) => t,
  });
  return { svc, updates };
}
const ME = { id: 'u-ann', role: 'sales' } as never;
const FULL = { discussionSummary: 'Talked', customerFeedback: 'Keen', visitResult: 'Booked', nextFollowUpDate: '2026-12-20', tags: ['hot'] };

describe('a management task report asks the channel', () => {
  it('the channel goes to the task, not into the report; a wrong one is refused', async () => {
    const { svc, updates } = mgmt({ id: 't1', report: { tags: ['old'] }, channel: null });
    await svc.saveReport(ME, 't1', { ...FULL, channel: 'call' });
    expect(updates[0].channel).toBe('call');
    expect(updates[0].report).not.toHaveProperty('channel');
    expect(updates[0].report.discussionSummary).toBe('Talked');
    await expect(svc.saveReport(ME, 't1', { channel: 'fax' })).rejects.toBeInstanceOf(BadRequestException);
    // a report saved without a channel leaves the task's as it was
    await svc.saveReport(ME, 't1', { visitResult: 'Again' });
    expect(updates[1]).not.toHaveProperty('channel');
  });

  it('a report is not sent without a channel', async () => {
    await expect(mgmt({ id: 't2', report: FULL, channel: null, status: 'in_progress' }).svc.submit(ME, 't2'))
      .rejects.toThrow('Channel (message, call or meet)');
    const ok = mgmt({ id: 't3', report: FULL, channel: 'meet', status: 'in_progress', assignedToId: 'e-ann', title: 'Visit' });
    await ok.svc.submit(ME, 't3');
    expect(ok.updates[0].status).toBe('submitted');
  });

  it('the report form asks it, and sends it with the report', () => {
    const page = src('web/src/pages/management/TaskDetailPage.tsx');
    expect(page).toMatch(/<ChannelPicker value=\{channel\} onChange=\{setChannel\} required \/>/);
    expect(page).toContain('{ ...rpt, channel }');
    expect(page).toMatch(/rptDone = [^\n]*isActivityChannel\(channel\)/);
    expect(page).toContain('<b>Channel:</b> {channelText(t.channel)}');
  });
});

describe('a General Note asks the channel when it is written', () => {
  it('in the customer\'s General Note tab, the deal and the new-customer form - an older note keeps none', () => {
    const records = src('web/src/components/CustomerRecords.tsx');
    expect(records).toContain("if (!noteEditId && !noteChannel) { setErr('Choose the channel: message, call or meet'); return; }");
    expect(records).toContain("data: { note: text, channel: noteChannel }");
    expect(records).toContain('<ChannelChip channel={channelOfRecord(r.data)} showNone />');
    const deal = src('web/src/pages/DealsPage.tsx');
    expect(deal).toContain("data: { note: noteText.trim(), channel: noteChannel }");
    expect(deal).toMatch(/disabled=\{busyRec \|\| !noteText.trim\(\) \|\| !isActivityChannel\(noteChannel\)\}/);
    const form = src('web/src/components/CustomerFormDialog.tsx');
    expect(form).toContain('if (form.note.trim() && !isActivityChannel(form.noteChannel))');
    expect(form).toContain('data: { note: generalNote, channel: form.noteChannel }');
  });

  it('the Home feed and the Activity panel show it; a General Note card no longer reads "conversation"', () => {
    const home = src('api/src/home/home.service.ts');
    expect(home).toContain("const channel = r.kind === 'conversation' ? channelOfRecord(d) : null;");
    expect(home).toMatch(/title: r.kind === 'conversation' \? \(channel \? channelText\(channel\)/);
    expect(home).toContain("channel: t.channel ?? null");
    expect(home).toContain('channel: channelOfKind(kind.kind)');
    expect(src('web/src/pages/HomePage.tsx')).toContain("{p.type !== 'conversation' && <ChannelChip channel={p.channel} />}");
    const panel = src('web/src/components/ActivityDetailDialog.tsx');
    expect(panel).toContain("kind === 'task' ? data?.channel : kind === 'visit' ? channelOfPlan(data) : kind === 'appointment' ? 'meet' : null");
    expect(panel).toContain('<ChannelChip channel={channel} showNone />');
  });

  it('code that makes tasks on its own is not asked for one', () => {
    const dto = Object.assign(new CreateTaskDto(), { title: 'x' });
    expect(dto.channel).toBeUndefined();
    expect(src('api/src/task/task.service.ts')).toContain('...(dto.channel ? { channel: dto.channel } : {})');
  });
});

describe('the department of a task', () => {
  const db = (opts: { departments?: string[]; lead?: string | null; fail?: boolean }) => ({
    department: { findUnique: async (a: any) => ((opts.departments ?? []).includes(a.where.id) ? { id: a.where.id } : null) },
    employee: {
      findUnique: async () => {
        if (opts.fail) throw new Error('down');
        return opts.lead === undefined ? null : { departmentId: opts.lead };
      },
    },
  });

  it('is the one chosen, else the lead person\'s, else none', async () => {
    expect(await departmentForNewTask(db({ departments: ['d-sales'], lead: 'd-ops' }) as never, 'e-ann', 'd-sales')).toBe('d-sales');
    expect(await departmentForNewTask(db({ lead: 'd-ops' }) as never, 'e-ann')).toBe('d-ops');
    expect(await departmentForNewTask(db({ lead: null }) as never, 'e-ann')).toBeNull();
    expect(await departmentForNewTask(db({}) as never, 'e-ann')).toBeNull();
    expect(await departmentForNewTask(db({ lead: 'd-ops' }) as never, null as never)).toBeNull();
  });

  it('a department not on the People → Master list is refused; a failed lookup of the lead never stops a task', async () => {
    await expect(departmentForNewTask(db({ departments: [] }) as never, 'e-ann', 'd-gone')).rejects.toThrow('People → Master');
    expect(await departmentForNewTask(db({ fail: true }) as never, 'e-ann')).toBeNull();
    expect(await departmentForNewTask({} as never, 'e-ann')).toBeNull();
  });

  it('the filter: its own department, or - when it has none - its lead person\'s', () => {
    expect(departmentWhere('d-sales')).toEqual({ OR: [{ departmentId: 'd-sales' }, { departmentId: null, assignedTo: { departmentId: 'd-sales' } }] });
    expect(src('api/src/management/task-board.service.ts')).toContain('if (q.department?.trim()) and.push(departmentWhere(q.department.trim()));');
    const page = src('web/src/pages/management/ManagementTasks.tsx');
    expect(page).toContain("...(department ? { department } : {}),");
    expect(page).toContain('<DepartmentSelect value={department}');
  });

  it('is shown on the task, and may be chosen when it is assigned', () => {
    expect(src('web/src/pages/management/TaskDetailPage.tsx')).toContain("['Department', `${t.department.name}${t.department.fromLead ? ' (of the person responsible)' : ''}`]");
    expect(src('web/src/pages/management/AssignTaskWizard.tsx')).toContain('departmentId: departmentId || undefined');
    expect(src('web/src/components/DepartmentSelect.tsx')).toContain("api.get<DepartmentOption[]>('/people/departments')");
  });
});

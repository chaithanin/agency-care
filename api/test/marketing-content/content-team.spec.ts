import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { MarketingContentController } from '../../src/marketing-content/marketing-content.controller';
import { ROLES_KEY } from '../../src/auth/guards';
import { bangkok } from '../../src/social-center/social-plan.rules';
import {
  CHANNELS, CHANNEL_LABEL, MAX_ESTIMATE_MINUTES, ONLINE, SECTIONS, actionsFrom, addDays, cleanItem, dateColumn, decideMove, delayProblem, dutiesOf,
  dutiesOn, estimateMinutes, flowOf, missingFor, moveOptions, movePath, nextStep, remindersFor, stepDone, stepsOfMove, taggedLineOn,
  type DutyItem, type ItemState,
} from '../../src/marketing-content/marketing-content.rules';
import {
  NO_LINK_CHANNELS, dropOutcome, hoursOfMinutes, hoursText, lateWords, minutesOfHours, needsLink,
} from '../../../web/src/pages/marketing/contentPlanner';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MANAGER_SLOT, ROLE_SECTIONS, ROLE_SLOTS, handOver, mayChangeRole, personFigures, roleOfSection, routeFor, routeSection,
  sectionFigures, teamGroups, timeView, windowOf, type StepRow,
} from '../../src/marketing-content/marketing-team.rules';

/**
 * The marketing team's role slots, each type of work's steps, the delay reason, the time view and the
 * Marketing reports (owner, 2026-12-31), against an in-memory database: nothing here reaches a real one.
 *
 *   "the position for the marketing role person can be changed but the role will stay"
 *   "Give them to option to see what they need to do today this week this plan"
 *   "if he delay he need to give reason why its been delay"
 */

// ── a small in-memory Prisma (as in content-service.spec.ts): just the filters the service uses ───
type Rec = Record<string, any>;
function matches(row: Rec, where: Rec | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'AND') return (cond as Rec[]).every((c) => matches(row, c));
    if (k === 'OR') return (cond as Rec[]).some((c) => matches(row, c));
    if (k === 'NOT') return !matches(row, cond);
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond !== 'object' || Array.isArray(cond)) return v === cond;
    return Object.entries(cond as Rec).every(([op, x]) => {
      switch (op) {
        case 'in': return (x as unknown[]).includes(v);
        case 'notIn': return !(x as unknown[]).includes(v);
        case 'has': return Array.isArray(v) && v.includes(x);
        case 'hasSome': return Array.isArray(v) && (x as unknown[]).some((y) => v.includes(y));
        case 'not': return x === null ? v != null : v !== x;
        case 'gte': return v != null && v >= x;
        case 'lte': return v != null && v <= x;
        case 'lt': return v != null && v < x;
        case 'contains': return typeof v === 'string' && v.toLowerCase().includes(String(x).toLowerCase());
        case 'mode': return true;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
let seq = 0;
function table(rows: Rec[] = [], unique?: (a: Rec, b: Rec) => boolean) {
  const apply = (r: Rec, data: Rec) => { for (const [k, v] of Object.entries(data)) r[k] = v; r.updatedAt = new Date(); };
  return {
    rows,
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x.id === where.id); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec = {}) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => {
      const row = { id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], channels: [], ...data };
      if (unique && rows.some((r) => unique(r, row))) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; apply(r, data); return r; },
    updateMany: async ({ where, data }: Rec) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => apply(r, data)); return { count: hit.length }; },
    groupBy: async () => [],
  };
}

// made-up people: Freya, Thom and Pook in three of the five roles, the other two open
const USERS = [
  { id: 'freya', name: 'Freya', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'thom', name: 'Thom', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'pook', name: 'Pook', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'nok', name: 'Nok', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'seller', name: 'Seller', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
];
const T0 = new Date('2026-12-31T02:00:00Z');

function setup(holders: [string, string][] = [['marketing_manager', 'freya'], ['seo_web_email', 'thom'], ['online_analyst', 'pook']]) {
  const db: Rec = {
    marketingContentItem: table([], (a, b) => !!a.planId && a.planId === b.planId && a.planDay === b.planDay),
    marketingContentPlan: table(),
    marketingApproval: table(),
    marketingContentStep: table(),
    // the partial unique index: one current holder per role
    marketingRoleHolder: table(holders.map(([role, userId], i) => ({ id: `h${i}`, role, userId, fromAt: T0, toAt: null, setById: 'boss', endedById: null })), (a, b) => a.role === b.role && a.toAt == null && b.toAt == null),
    attachment: table(),
    // a card's latest chat line and change (the Board, merged in)
    taskComment: table(),
    auditLog: table(),
    user: table(USERS.map((u) => ({ ...u }))),
    employee: table(),
    masterData: table(),
    marketingBudget: table(),
  };
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const sent: { key: string; to: string; title: string }[] = [];
  const notif = { createInAppFor: jest.fn(async (key: string, to: string, title: string) => { sent.push({ key, to, title }); return { id: 'n' }; }) };
  const audit = { log: jest.fn(async () => undefined) };
  return { db, sent, audit, svc: new MarketingContentService(db as any, audit as any, notif as any) };
}
const me = (id: string, role = 'marketing') => ({ id, name: USERS.find((u) => u.id === id)?.name ?? id, role, activeRole: role, additionalRoles: [], isImpersonated: false, email: '' }) as any;
const today = () => bangkok(Date.now()).day;

// ── each type's steps ───────────────────────────────────────────────────────────────────────────

describe('each type of work has its own short step list', () => {
  const item = (section: string | null, status = 'draft'): DutyItem & { section: string | null } => ({
    id: 'i', title: 'x', status, ownerId: 'w', designerId: 'd', approverId: 'boss', publishAt: new Date('2027-01-20T03:00:00Z'), copyDueOn: null, designDueOn: null, section,
  });

  it('every type has steps, and approval only where it makes sense', () => {
    const steps = Object.fromEntries(SECTIONS.map((s) => [s, flowOf(s).steps.join(' > ')]));
    expect(steps).toEqual({
      post: 'write_copy > design > send_for_approval > approve > publish',
      design: 'write_copy > design > send_for_approval > approve > publish',
      video: 'write_copy > design > send_for_approval > approve > publish',
      seo_blog: 'write_copy > design > send_for_approval > approve > publish',
      website: 'write_copy > design > send_for_approval > approve > publish',
      email: 'write_copy > design > send_for_approval > approve > publish',
      ads: 'write_copy > design > send_for_approval > approve > publish',
      seo: 'write_copy > publish',
      report: 'write_copy > send_for_approval > approve > publish',
      admin: 'publish',
    });
    // each type calls its steps what its people do
    expect(flowOf('video').labels.design).toBe('Shoot and edit the video');
    expect(flowOf('design').labels.write_copy).toBe('Write the brief');
    expect(flowOf('email').labels.publish).toBe('Send the e-mail');
    expect(flowOf('ads').labels.publish).toBe('Start the ad');
    expect(flowOf('admin').labels.publish).toBe('Mark it done');
    // no type: the planner exactly as it was
    expect(flowOf(null).steps).toEqual(flowOf('post').steps);
    expect(flowOf('nonsense').section).toBeNull();
  });

  it('the buttons follow the steps: a report skips the design, SEO and admin skip the approval', () => {
    // and back to Draft from any stage before Published (the Board)
    expect(actionsFrom('copy_ready', 'post')).toEqual(['design_ready', 'cancel', 'to_draft']);
    expect(actionsFrom('copy_ready', 'report')).toEqual(['submit', 'cancel', 'to_draft']);
    expect(actionsFrom('copy_ready', 'seo')).toEqual(['publish', 'cancel', 'to_draft']);
    expect(actionsFrom('draft', 'admin')).toEqual(['publish', 'cancel']);
    expect(actionsFrom('draft', 'post')).toEqual(['copy_ready', 'cancel']);
    // NEGATIVE: a post is never published before it is approved
    expect(actionsFrom('design_ready', 'post')).not.toContain('publish');
    expect(actionsFrom('copy_ready', 'report')).not.toContain('publish');
    // a decision already asked for can still be made, whatever the type became since
    expect(actionsFrom('waiting_approval', 'seo')).toEqual(['approve', 'ask_changes', 'cancel', 'to_draft']);
  });

  it('the duties follow the steps too, with each type\'s own words', () => {
    expect(dutiesOn('w', item('report', 'copy_ready')).map((d) => d.kind)).toEqual(['send_for_approval']);
    expect(dutiesOn('d', item('report', 'copy_ready'))).toEqual([]); // nobody designs a report
    expect(dutiesOn('w', item('admin')).map((d) => d.kind)).toEqual(['publish']);
    expect(dutiesOn('w', item('seo', 'copy_ready')).map((d) => d.kind)).toEqual(['publish']);
    expect(dutiesOn('d', item('video')).map((d) => d.kind)).toEqual(['design']);
    expect(dutiesOn('w', item(null)).map((d) => d.kind)).toEqual(['write_copy']);
  });

  it('a report needs no category and no design; a post still needs both', () => {
    const base = { status: 'copy_ready', ownerId: 'w', designerId: null, approverId: 'boss', createdById: 'w', copyText: 'Figures', canvaUrl: null, channels: [], title: 'December report', category: '' };
    expect(missingFor('submit', { ...base, section: 'report' })).toBeNull();
    expect(missingFor('submit', { ...base, section: 'post', status: 'design_ready' })).toBe('Choose a category first');
    // its design is not asked for first (owner, 2027-01-02: "Free while it's made")
    expect(missingFor('submit', { ...base, section: 'post', status: 'design_ready', category: 'project' })).toBeNull();
    // an admin job needs no copy at all
    expect(missingFor('publish', { ...base, copyText: '', section: 'admin', status: 'draft' })).toBeNull();
  });

  it('a type with no approval is reminded on its day once its own steps are done', () => {
    const seoJob = { ...item('seo', 'copy_ready'), publishAt: new Date('2027-01-20T03:00:00Z'), remindersSent: [] };
    expect(remindersFor(seoJob, Date.parse('2027-01-20T02:00:00Z')).map((r) => r.kind)).toContain('publish_today');
    expect(remindersFor({ ...seoJob, section: 'post' }, Date.parse('2027-01-20T02:00:00Z')).map((r) => r.kind)).not.toContain('publish_today');
  });
});

// ── the role slots ──────────────────────────────────────────────────────────────────────────────

describe('the five role slots: the role stays, the person changes', () => {
  const holders = { marketing_manager: 'freya', seo_web_email: 'thom', online_analyst: 'pook' };

  it('each section belongs to one role; Ads goes to the Online analyst', () => {
    expect(roleOfSection('ads')).toBe('online_analyst');
    expect(roleOfSection('seo_blog')).toBe('seo_web_email');
    expect(roleOfSection('video')).toBe('video_creation');
    expect(roleOfSection(null)).toBeNull();
    // every section has exactly one role
    const all = ROLE_SLOTS.flatMap((r) => ROLE_SECTIONS[r]).sort();
    expect(all).toEqual([...SECTIONS].sort());
  });

  it('an open role routes its work to the Marketing manager; with both open, to nobody yet', () => {
    expect(routeFor('graphic_designer', holders)).toEqual({ userId: 'freya', via: 'manager' });
    expect(routeFor('online_analyst', holders)).toEqual({ userId: 'pook', via: 'holder' });
    expect(routeFor('video_creation', {})).toEqual({ userId: null, via: 'nobody' });
    expect(routeSection('design', holders)).toEqual({ userId: 'freya', as: 'design', role: 'graphic_designer' });
    expect(routeSection('ads', holders)).toEqual({ userId: 'pook', as: 'write', role: 'online_analyst' });
  });

  it('the Team tab: the five slots in order first, then others only when they have work', () => {
    const g = teamGroups(holders, [{ id: 'freya' }, { id: 'thom' }, { id: 'pook' }, { id: 'nok' }, { id: 'boss' }], new Set(['boss', 'thom']));
    expect(g.roles.map((r) => `${r.label}: ${r.holderId ?? `open → ${r.routesToId}`}`)).toEqual([
      'Marketing manager: freya',
      'SEO / Website / Email marketing: thom',
      'Online analyst / reports / admin: pook',
      'Graphic Designer: open → freya',
      'Video Creation: open → freya',
    ]);
    expect(g.others).toEqual(['boss']); // Nok has nothing, so is not listed; Thom is in a slot already
  });

  it('managers change any role; the Marketing manager the other four', () => {
    expect(mayChangeRole({ id: 'boss', role: 'manager' }, MANAGER_SLOT, holders)).toBeNull();
    expect(mayChangeRole({ id: 'freya', role: 'marketing' }, 'graphic_designer', holders)).toBeNull();
  });

  it('NEGATIVE: the Marketing manager cannot change the Marketing manager role; nobody else outside managers changes any', () => {
    expect(mayChangeRole({ id: 'freya', role: 'marketing' }, MANAGER_SLOT, holders)).toBe('Only a manager can change who is Marketing manager');
    for (const r of ROLE_SLOTS) {
      expect(mayChangeRole({ id: 'thom', role: 'marketing' }, r, holders)).not.toBeNull();
      expect(mayChangeRole({ id: 'seller', role: 'sales' }, r, holders)).not.toBeNull();
    }
  });

  it('handing over moves open work only, and only the places the old person held', () => {
    const job = { id: 'a', status: 'draft', ownerId: 'thom', designerId: 'freya', approverId: 'boss' };
    expect(handOver(job, 'thom', 'nok', false)).toEqual({ patch: { ownerId: 'nok' } });
    expect(handOver({ ...job, status: 'published' }, 'thom', 'nok', false)).toBeNull();
    expect(handOver({ ...job, status: 'cancelled' }, 'thom', 'nok', false)).toBeNull();
    // an approver moves only to someone who may approve
    expect(handOver({ ...job, approverId: 'thom', ownerId: 'pook' }, 'thom', 'nok', false)).toBeNull();
    // never so that a writer approves their own copy: listed to hand over by hand
    expect(handOver({ ...job, ownerId: 'thom', approverId: 'boss' }, 'thom', 'boss', true)).toEqual({ conflict: 'Its writer would approve their own copy' });
  });
});

// ── today, this week, this plan ─────────────────────────────────────────────────────────────────

describe('each person\'s time: today, this week, this plan', () => {
  it('the week runs Monday to Sunday in Thai time: Sunday 23:30 is last week, Monday 00:10 the new one', () => {
    // 2027-01-03 is a Sunday; Bangkok is UTC+7
    expect(windowOf('week', Date.parse('2027-01-03T16:30:00Z'))).toMatchObject({ today: '2027-01-03', from: '2026-12-28', to: '2027-01-03' });
    expect(windowOf('week', Date.parse('2027-01-03T17:10:00Z'))).toMatchObject({ today: '2027-01-04', from: '2027-01-04', to: '2027-01-10' });
    // at 06:30 UTC on the 31st it is already the 31st in Pattaya: still December, the plan is the month
    expect(windowOf('plan', Date.parse('2027-02-10T03:00:00Z'))).toMatchObject({ from: '2027-02-01', to: '2027-02-28' });
    expect(windowOf('today', Date.parse('2026-12-31T17:30:00Z'))).toMatchObject({ from: '2027-01-01', to: '2027-01-01' });
  });

  it('late first, then by due day; the count; the busiest days', () => {
    const d = (itemId: string, due: string | null, overdue = false) => ({ itemId, title: itemId, status: 'draft', kind: 'write_copy' as const, label: 'Write the copy', due, overdue, today: false });
    const duties = [d('later', '2027-01-08'), d('first', '2027-01-05'), d('late', '2027-01-01', true), d('again', '2027-01-05'), d('nodate', null), d('next week', '2027-01-12')];
    const w = { kind: 'week' as const, from: '2027-01-04', to: '2027-01-10' };
    const v = timeView(duties, w);
    expect(v.list.map((x) => x.itemId)).toEqual(['late', 'first', 'again', 'later']);
    expect(v.count).toBe(4);
    expect(v.late).toBe(1);
    expect(v.busiest[0]).toMatchObject({ day: '2027-01-05', count: 2 });
    expect(v.days.map((x) => x.count)).toEqual([0, 2, 0, 0, 1, 0, 0]);
    // the month counts the undated ones too
    expect(timeView(duties, { kind: 'plan', from: '2027-01-01', to: '2027-01-31' }).count).toBe(6);
  });
});

// ── the delay reason ────────────────────────────────────────────────────────────────────────────

describe('a late step moves on only with a reason', () => {
  const late0: DutyItem = { id: 'i', title: 'x', status: 'draft', ownerId: 'w', designerId: 'd', approverId: 'boss', publishAt: new Date('2027-01-10T03:00:00Z'), copyDueOn: new Date('2027-01-05T00:00:00Z'), designDueOn: null };

  it('each action finishes its step, of whoever the step was', () => {
    expect(stepDone('copy_ready', late0, '2027-01-07')).toEqual({ step: 'write_copy', userId: 'w', due: '2027-01-05', daysLate: 2 });
    expect(stepDone('design_ready', { ...late0, status: 'copy_ready' }, '2027-01-10')).toEqual({ step: 'design', userId: 'd', due: '2027-01-10', daysLate: 0 });
    expect(stepDone('copy_ready', { ...late0, status: 'changes_asked' }, '2027-01-12')).toMatchObject({ step: 'fix_changes', userId: 'w', daysLate: 2 });
    expect(stepDone('cancel', late0, '2027-01-12')).toBeNull();
  });

  it('NEGATIVE: late with no reason, or a blank one, is refused; on time needs none', () => {
    const late = stepDone('copy_ready', late0, '2027-01-07');
    expect(delayProblem(late, undefined)).toBe('It is 2 days late (due 2027-01-05). Say why it is late before it moves on');
    expect(delayProblem(late, '   ')).not.toBeNull();
    expect(delayProblem(late, 'Waited for the price list')).toBeNull();
    expect(delayProblem(stepDone('copy_ready', late0, '2027-01-05'), undefined)).toBeNull();
  });
});

// ── the service ─────────────────────────────────────────────────────────────────────────────────

describe('the service: roles, routing, delay reasons and reports', () => {
  it('an item of an open role goes to the Marketing manager; a type in a held role to its holder', async () => {
    const { svc } = setup();
    const design = await svc.create(me('thom'), { title: 'Banner', section: 'design', ownerId: 'thom' });
    expect(design.designer?.id).toBe('freya'); // Graphic Designer is open: Freya has it
    const ads = await svc.create(me('freya'), { title: 'January ads', section: 'ads' });
    expect(ads.owner?.id).toBe('pook');
    expect(ads.sectionName).toBe('Ads');
    // someone picked by hand is kept
    const picked = await svc.create(me('freya'), { title: 'Picked', section: 'ads', ownerId: 'thom' });
    expect(picked.owner?.id).toBe('thom');
  });

  it('NEGATIVE: someone outside Marketing can add work for themselves, not for another person', async () => {
    const { svc, db } = setup();
    await expect(svc.create(me('seller', 'sales'), { title: 'For Thom', ownerId: 'thom' })).rejects.toThrow('Only the marketing team and managers can give work to someone else');
    await expect(svc.create(me('seller', 'sales'), { title: 'With a designer', designerId: 'nok' })).rejects.toThrow('Only the marketing team and managers can give work to someone else');
    await expect(svc.savePlan(me('seller', 'sales'), null, { title: 'Weekly', category: 'project', ownerId: 'thom', repeat: 'weekly', weekdays: [1], time: '11:00', startsOn: '2027-01-04' })).rejects.toThrow('Only the marketing team and managers can give work to someone else');
    expect(db.marketingContentItem.rows).toEqual([]);
    expect(db.marketingContentPlan.rows).toEqual([]);
    // control: for themselves it is fine, and the team gives work to anyone
    expect((await svc.create(me('seller', 'sales'), { title: 'My own' })).owner?.id).toBe('seller');
    expect((await svc.create(me('thom'), { title: 'For Pook', ownerId: 'pook' })).owner?.id).toBe('pook');
    // and the planner's own door stays shut to sellers
    expect(Reflect.getMetadata(ROLES_KEY, MarketingContentController)).not.toContain('sales');
  });

  it('changing the holder moves open work, not finished work; the reports credit who did each step', async () => {
    const { svc, db, sent } = setup([['marketing_manager', 'freya'], ['seo_web_email', 'thom']]);
    const day = addDays(today(), 5);
    const open = await svc.create(me('freya'), { title: 'Blog: sea view', section: 'seo_blog', copyText: 'Words', publishAt: `${day}T10:00`, approverId: 'boss' });
    expect(open.owner?.id).toBe('thom');
    const done = await svc.create(me('freya'), { title: 'Fix the titles', section: 'seo', copyText: 'List' });
    await svc.act(me('thom'), done.id, 'copy_ready', {});
    await svc.act(me('thom'), done.id, 'publish', { url: 'https://example.test/page' });
    const other = await svc.create(me('freya'), { title: 'A post', ownerId: 'thom' }); // no type: not the role's to move
    sent.length = 0;

    const r = await svc.setRole(me('boss', 'manager'), 'seo_web_email', { userId: 'nok' });
    expect(r.moved).toBe(1);
    expect(r.left).toEqual([expect.objectContaining({ id: other.id, why: expect.stringContaining('no type') })]);
    const rows = db.marketingContentItem.rows;
    expect(rows.find((x: Rec) => x.id === open.id).ownerId).toBe('nok');
    expect(rows.find((x: Rec) => x.id === done.id).ownerId).toBe('thom'); // finished: stays with Thom
    expect(rows.find((x: Rec) => x.id === other.id).ownerId).toBe('thom');
    // the history: Thom's row ended, Nok's open
    const hist = db.marketingRoleHolder.rows.filter((x: Rec) => x.role === 'seo_web_email');
    expect(hist.map((x: Rec) => `${x.userId}:${x.toAt ? 'ended' : 'now'}:${x.endedById ?? ''}`)).toEqual(['thom:ended:boss', 'nok:now:']);
    expect(sent.map((s) => s.to)).toEqual(['nok']);
    // the steps Thom finished stay his in the report
    const rep = await svc.reports(me('boss', 'manager'), { from: addDays(today(), -1), to: addDays(today(), 10) });
    const thom = rep.people.find((p: Rec) => p.person.id === 'thom');
    expect(thom).toMatchObject({ steps: 2, onTime: 2, roles: [] });
    const nok = rep.people.find((p: Rec) => p.person.id === 'nok');
    expect(nok).toMatchObject({ steps: 0, roles: [{ code: 'seo_web_email' }], open: [open.id] });
    const seo = rep.sections.find((s: Rec) => s.code === 'seo');
    expect(seo).toMatchObject({ ownerId: 'nok', posted: [done.id], steps: 2 });
    expect(seo.owners.map((o: Rec) => o.userId)).toEqual(['thom', 'nok']);
  });

  it('filling an open role moves the work the Marketing manager held for it, only in the role\'s place', async () => {
    const { svc, db } = setup();
    const banner = await svc.create(me('thom'), { title: 'Banner', section: 'design', ownerId: 'thom' });
    const brief = await svc.create(me('freya'), { title: 'Freya writes this brief', section: 'design', designerId: 'thom' });
    expect(banner.designer?.id).toBe('freya');
    const r = await svc.setRole(me('freya'), 'graphic_designer', { userId: 'nok' });
    expect(r.moved).toBe(1);
    const rows = db.marketingContentItem.rows;
    expect(rows.find((x: Rec) => x.id === banner.id)).toMatchObject({ ownerId: 'thom', designerId: 'nok' });
    // Freya writing a design brief is not the designer's place: it stays hers
    expect(rows.find((x: Rec) => x.id === brief.id)).toMatchObject({ ownerId: 'freya', designerId: 'thom' });
    expect(r.left).toEqual([]);
    // handOver says the same
    expect(handOver({ id: 'a', status: 'draft', ownerId: 'freya', designerId: 'freya', approverId: 'boss' }, 'freya', 'nok', false, 'design')).toEqual({ patch: { designerId: 'nok' } });
  });

  it('leaving a role open moves its work to the Marketing manager', async () => {
    const { svc, db } = setup();
    const adSet = await svc.create(me('freya'), { title: 'Ad set', section: 'ads' });
    expect(adSet.owner?.id).toBe('pook');
    const r = await svc.setRole(me('freya'), 'online_analyst', {});
    expect(r.moved).toBe(1);
    expect(db.marketingContentItem.rows[0].ownerId).toBe('freya');
    expect(await svc.holders()).toEqual({ marketing_manager: 'freya', seo_web_email: 'thom' });
  });

  it('NEGATIVE: the Marketing manager cannot change the Marketing manager role; someone outside Marketing cannot change any role', async () => {
    const { svc, db } = setup();
    await expect(svc.setRole(me('freya'), 'marketing_manager', { userId: 'thom' })).rejects.toThrow('Only a manager can change who is Marketing manager');
    for (const role of ROLE_SLOTS) {
      await expect(svc.setRole(me('seller', 'sales'), role, { userId: 'seller' })).rejects.toThrow(/Only a manager/);
      await expect(svc.setRole(me('thom'), role, { userId: 'nok' })).rejects.toThrow(/Only a manager/);
    }
    await expect(svc.setRole(me('boss', 'manager'), 'nonsense', { userId: 'nok' })).rejects.toThrow('Unknown marketing role');
    expect(db.marketingRoleHolder.rows.every((x: Rec) => x.toAt === null)).toBe(true);
    expect(db.marketingRoleHolder.rows).toHaveLength(3);
    // control: a manager can, and the Marketing manager can fill an open role
    await svc.setRole(me('freya'), 'graphic_designer', { userId: 'nok' });
    await svc.setRole(me('boss', 'manager'), 'marketing_manager', { userId: 'thom' });
    expect(await svc.holders()).toMatchObject({ marketing_manager: 'thom', graphic_designer: 'nok' });
  });

  it('NEGATIVE: a late step is refused without a reason; with one it moves and the reason is kept', async () => {
    const { svc, db } = setup();
    const lateCopy = await svc.create(me('freya'), { title: 'Late copy', section: 'post', ownerId: 'thom', copyText: 'Hello', copyDueOn: addDays(today(), -3) });
    await expect(svc.act(me('thom'), lateCopy.id, 'copy_ready', {})).rejects.toThrow(/3 days late .* Say why it is late/);
    await expect(svc.act(me('thom'), lateCopy.id, 'copy_ready', { reason: ' ' })).rejects.toThrow(/Say why it is late/);
    expect(db.marketingContentItem.rows[0].status).toBe('draft');
    expect(db.marketingContentStep.rows).toEqual([]);
    // the item says so before the press, so the page asks first
    expect((await svc.one(me('thom'), lateCopy.id)).actions.find((a: Rec) => a.action === 'copy_ready')).toMatchObject({ late: 3 });
    await svc.act(me('thom'), lateCopy.id, 'copy_ready', { reason: 'Waited for the price list' });
    expect(db.marketingContentStep.rows[0]).toMatchObject({ itemId: lateCopy.id, step: 'write_copy', userId: 'thom', doneById: 'thom', daysLate: 3, delayReason: 'Waited for the price list' });
    // the report lists the reason under the person and the section
    const rep = await svc.reports(me('boss', 'manager'), { from: addDays(today(), -7), to: today() });
    expect(rep.people.find((p: Rec) => p.person.id === 'thom')).toMatchObject({ steps: 1, late: 1, onTimeRate: 0, avgDelay: 3, reasons: [expect.objectContaining({ reason: 'Waited for the price list', daysLate: 3 })] });
    expect(rep.sections.find((s: Rec) => s.code === 'post')).toMatchObject({ stepsLate: 1, lateStepItems: [lateCopy.id] });
  });

  it('my duties for today, this week and this plan', async () => {
    const { svc } = setup();
    await svc.create(me('freya'), { title: 'Today', ownerId: 'thom', copyDueOn: today(), publishAt: `${addDays(today(), 20)}T10:00` });
    await svc.create(me('freya'), { title: 'Late', ownerId: 'thom', copyDueOn: addDays(today(), -2) });
    await svc.create(me('freya'), { title: 'Far', ownerId: 'thom', copyDueOn: addDays(today(), 40) });
    const d = await svc.duties(me('thom'), undefined, 'today');
    expect(d.window.kind).toBe('today');
    expect(d.time.list.map((x: Rec) => x.title)).toEqual(['Late', 'Today']);
    const far = await svc.duties(me('thom'), undefined, 'nonsense');
    expect(far.window.kind).toBe('today'); // anything else: today
  });
});

describe('report figures', () => {
  const row = (id: string, status: string, pub: string | null, publishedAt: string | null, section = 'ads') => ({
    id, title: id, status, ownerId: 'pook', designerId: null, approverId: 'boss', section,
    publishAt: pub ? new Date(`${pub}T03:00:00Z`) : null, copyDueOn: null, designDueOn: null,
    publishedAt: publishedAt ? new Date(`${publishedAt}T03:00:00Z`) : null, createdAt: new Date('2026-12-01T00:00:00Z'),
  });
  const step = (itemId: string, userId: string, daysLate: number): StepRow => ({ id: `s-${itemId}-${userId}`, itemId, step: 'publish', userId, doneById: userId, dueOn: null, doneAt: new Date('2027-01-05T03:00:00Z'), daysLate, delayReason: daysLate ? 'Waiting for the budget' : null });

  it('a section: open, late now, to go out, posted, posted after its day, with the items of each', () => {
    const items = [row('onTime', 'published', '2027-01-05', '2027-01-05'), row('after', 'published', '2027-01-03', '2027-01-06'), row('late', 'draft', '2027-01-02', null), row('soon', 'draft', '2027-01-20', null)];
    const f = sectionFigures(items, [step('after', 'pook', 3)], '2027-01-08', '2027-01-01', '2027-01-31');
    expect(f).toMatchObject({ open: ['late', 'soon'], late: ['late'], toPost: ['late', 'soon'], posted: ['onTime', 'after'], postedLate: ['after'], steps: 1, stepsLate: 1 });
    expect(f.reasons[0]).toMatchObject({ itemId: 'after', reason: 'Waiting for the budget', daysLate: 3 });
  });

  it('a person: on-time rate and average delay of their own steps only', () => {
    const steps = [step('a', 'pook', 0), step('b', 'pook', 2), step('c', 'pook', 4), step('d', 'thom', 9)];
    expect(personFigures('pook', [], steps, '2027-01-08')).toMatchObject({ steps: 3, onTime: 1, late: 2, onTimeRate: 33, avgDelay: 3 });
    expect(personFigures('nok', [], steps, '2027-01-08')).toMatchObject({ steps: 0, onTimeRate: null, avgDelay: null });
  });
});

// ── the Board merged in: each type of work's own steps, and a late step's reason on a drag ─────────

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const thomActor = { id: 'thom', role: 'marketing' };
const card = (over: Partial<ItemState> = {}): ItemState => ({
  status: 'draft', ownerId: 'thom', designerId: null, approverId: 'boss', createdById: 'thom', taggedIds: [],
  copyText: 'Hello', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit', channels: ['facebook'],
  title: 'Launch', category: 'project', section: 'post', ...over,
});

describe('the Board follows each type of work\'s steps', () => {
  it('a post moves as before: Draft to Waiting for approval in one drop, never past the approver', () => {
    expect(movePath('draft', 'waiting_approval', flowOf('post'))).toEqual({ actions: ['copy_ready', 'design_ready', 'submit'] });
    expect(movePath('draft', 'published', flowOf('post'))).toEqual({ refused: 'It can be marked published once it is approved' });
    // no type at all: the planner as it was
    expect(movePath('draft', 'waiting_approval')).toEqual({ actions: ['copy_ready', 'design_ready', 'submit'] });
  });

  it('SEO work: written down, then live, in one drop; a link is asked for an online channel, none for an e-mail', () => {
    const seo = card({ section: 'seo', approverId: null, category: '' });
    expect(movePath('draft', 'published', flowOf('seo'))).toEqual({ actions: ['copy_ready', 'publish'] });
    expect(decideMove(seo, 'published', thomActor, {}, true)).toMatchObject({ to: 'published', actions: ['copy_ready', 'publish'], asks: 'url' });
    expect(decideMove(seo, 'published', thomActor)).toEqual({ refused: expect.stringMatching(/link/i) });
    expect(decideMove(seo, 'published', thomActor, { url: 'https://www.facebook.com/p/1' })).toMatchObject({ to: 'published' });
    expect(decideMove({ ...seo, channels: ['email'] }, 'published', thomActor)).toMatchObject({ to: 'published' });
  });

  it('a report skips the design; admin work is one step', () => {
    expect(movePath('draft', 'waiting_approval', flowOf('report'))).toEqual({ actions: ['copy_ready', 'submit'] });
    expect(movePath('draft', 'published', flowOf('admin'))).toEqual({ actions: ['publish'] });
  });

  it('NEGATIVE: a column the type of work has no step for is refused, saying so', () => {
    expect(movePath('draft', 'design_ready', flowOf('seo'))).toEqual({ refused: 'SEO work has no design step' });
    expect(movePath('copy_ready', 'waiting_approval', flowOf('seo'))).toEqual({ refused: 'SEO work has no approval step' });
    expect(movePath('draft', 'approved', flowOf('admin'))).toEqual({ refused: 'Admin work has no approval step' });
    expect(movePath('draft', 'copy_ready', flowOf('admin'))).toEqual({ refused: 'Admin work has no copy step' });
    expect(movePath('copy_ready', 'design_ready', flowOf('report'))).toEqual({ refused: 'Report work has no design step' });
    const opts = moveOptions(card({ section: 'seo' }), thomActor, 1);
    expect(opts.find((o) => o.to === 'design_ready')).toMatchObject({ missing: 'SEO work has no design step' });
  });

  it('a person tagged on it is told the next step of its own type', () => {
    expect(nextStep('copy_ready', flowOf('seo'))).toBe('publish');
    expect(nextStep('copy_ready', flowOf('report'))).toBe('send_for_approval');
    expect(nextStep('copy_ready', flowOf('post'))).toBe('design');
    expect(nextStep('draft', flowOf('admin'))).toBe('publish');
    expect(nextStep('published', flowOf('post'))).toBeNull();
    const it = { id: 'i', title: 'Page', status: 'copy_ready', ownerId: 'thom', designerId: null, approverId: null, taggedIds: ['pook'], publishAt: null, copyDueOn: null, designDueOn: null, section: 'seo' };
    expect(taggedLineOn('pook', it)).toEqual({ label: 'Tagged · waits for publishing', due: null });
    expect(taggedLineOn('pook', { ...it, section: 'post' })).toEqual({ label: 'Tagged · waits for the design', due: null });
  });
});

describe('a late step on a drag asks why, as its button does (owner, 2026-12-31: "Required before it moves on")', () => {
  const lateItem = (): DutyItem & ItemState => ({
    ...card(), id: 'i1', publishAt: null, copyDueOn: dateColumn(addDays('2027-01-10', -3)), designDueOn: dateColumn('2027-01-12'),
  });

  it('each column says how late its latest step is, so the page asks first', () => {
    const it = lateItem();
    const opts = moveOptions(it, thomActor, 1, { it, today: '2027-01-10' });
    expect(opts.find((o) => o.to === 'copy_ready')).toMatchObject({ missing: null, late: 3, due: '2027-01-07' });
    // ahead through three steps: only the copy is late; the latest is still 3 days
    expect(opts.find((o) => o.to === 'waiting_approval')).toMatchObject({ missing: null, late: 3 });
    expect(opts.find((o) => o.to === 'cancelled')).toMatchObject({ late: 0 });
    const steps = stepsOfMove(['copy_ready', 'design_ready', 'submit'], ['draft', 'copy_ready', 'design_ready'], it, '2027-01-10');
    expect(steps.done.map((d) => [d.step, d.daysLate])).toEqual([['write_copy', 3], ['design', 0], ['send_for_approval', 0]]);
    expect(steps.latest).toMatchObject({ step: 'write_copy', daysLate: 3 });
  });

  it('the page: a late drop asks why before it goes, and sends the reason', () => {
    expect(dropOutcome({ status: 'draft', moves: [{ to: 'copy_ready', missing: null, asks: null, late: 2, due: '2027-01-08' }] }, 'copy_ready')).toEqual({ asks: null, late: 2, due: '2027-01-08' });
    expect(lateWords(1)).toBe('1 day late');
    const board = WEB('pages', 'marketing', 'ContentBoard.tsx');
    expect(board).toContain('Why is it late?');
    expect(board).toContain('if (kind || o.late > 0) { setAsk(');
    expect(board).toContain('...(a.late > 0 ? { reason: a.reason.trim() } : {})');
    expect(board).toContain('disabled={reasonShort || textMissing}');
    // the "Move to…" menu says it before the press
    expect(board).toContain('`${lateWords(late)}: asks why`');
  });

  it('NEGATIVE: a drop ahead through a late step is refused without a reason; with one, every step is written, the reason on the late one', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('freya'), {
      title: 'Late launch', section: 'post', category: 'project', ownerId: 'thom', approverId: 'boss', copyText: 'Hello',
      canvaUrl: 'https://www.canva.com/design/DAGabc123/edit', copyDueOn: addDays(today(), -3), designDueOn: addDays(today(), 2),
    });
    expect((await svc.one(me('thom'), it.id)).moves.find((m: Rec) => m.to === 'waiting_approval')).toMatchObject({ missing: null, late: 3 });
    await expect(svc.move(me('thom'), it.id, { to: 'waiting_approval' })).rejects.toThrow(/3 days late .* Say why it is late/);
    await expect(svc.move(me('thom'), it.id, { to: 'waiting_approval', reason: 'x' })).rejects.toThrow(/Say why it is late/);
    expect(db.marketingContentItem.rows[0].status).toBe('draft');
    expect(db.marketingContentStep.rows).toEqual([]);
    await svc.move(me('thom'), it.id, { to: 'waiting_approval', reason: 'The price list came late' });
    expect(db.marketingContentItem.rows[0].status).toBe('waiting_approval');
    expect(db.marketingContentStep.rows.map((r: Rec) => [r.step, r.daysLate, r.delayReason])).toEqual([
      ['write_copy', 3, 'The price list came late'], ['design', 0, null], ['send_for_approval', 0, null],
    ]);
  });

  it('NEGATIVE: one step on a drag asks the same as its button', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('freya'), { title: 'Late copy', section: 'post', ownerId: 'thom', copyText: 'Hello', copyDueOn: addDays(today(), -2) });
    await expect(svc.move(me('thom'), it.id, { to: 'copy_ready' })).rejects.toThrow(/2 days late/);
    await svc.move(me('thom'), it.id, { to: 'copy_ready', reason: 'Was on leave' });
    expect(db.marketingContentStep.rows[0]).toMatchObject({ step: 'write_copy', daysLate: 2, delayReason: 'Was on leave' });
  });

  it('NEGATIVE: an SEO card cannot be dragged to Design ready', async () => {
    const { svc } = setup();
    const it = await svc.create(me('thom'), { title: 'Fix the titles', section: 'seo', ownerId: 'thom', copyText: 'List' });
    await expect(svc.move(me('thom'), it.id, { to: 'design_ready' })).rejects.toThrow('SEO work has no design step');
  });
});

// ── how long the work takes (owner, 2026-12-31: "Yes, add the column") ───────────────────────────

describe('how long the work takes (estimate_minutes)', () => {
  it('whole minutes up to a week; empty is "not said yet"', () => {
    expect(MAX_ESTIMATE_MINUTES).toBe(10_080);
    expect(estimateMinutes(90)).toEqual({ minutes: 90, problem: null });
    expect(estimateMinutes(0)).toEqual({ minutes: 0, problem: null });
    expect(estimateMinutes(10_080)).toEqual({ minutes: 10_080, problem: null });
    for (const empty of [null, undefined, '']) expect(estimateMinutes(empty)).toEqual({ minutes: null, problem: null });
  });

  it('NEGATIVE: out of range, part minutes and words are refused, and the item is not saved', () => {
    expect(estimateMinutes(-5).problem).toBe('How long is between 0 and 168 hours (one week)');
    expect(estimateMinutes(10_081).problem).toBe('How long is between 0 and 168 hours (one week)');
    expect(estimateMinutes(1.5).problem).toBe('How long is not a number of hours');
    expect(estimateMinutes('abc').problem).toBe('How long is not a number of hours');
    expect(estimateMinutes('90').problem).toBe('How long is not a number of hours');
    for (const bad of [-5, 10_081, 1.5, 'abc']) {
      const r = cleanItem({ title: 'Reel', ownerId: 'thom', estimateMinutes: bad }, ['project']);
      expect(r.value).toBeNull();
      expect(r.problems.join(' ')).toMatch(/How long/);
    }
  });

  it('a time alone is something typed: the draft saves as Untitled', () => {
    expect(cleanItem({ ownerId: 'thom', estimateMinutes: 60 }, ['project']).value).toMatchObject({ title: 'Untitled', estimateMinutes: 60 });
    // an edit that does not send it keeps it
    expect(cleanItem({ title: 'Reel' }, ['project'], { ownerId: 'thom', estimateMinutes: 45 }).value).toMatchObject({ estimateMinutes: 45 });
  });

  it('the service keeps it, says it, and clears it; NEGATIVE: a wrong one changes nothing', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('thom'), { title: 'Reel', ownerId: 'thom', estimateMinutes: 150 });
    expect(it.estimateMinutes).toBe(150);
    expect(db.marketingContentItem.rows[0].estimateMinutes).toBe(150);
    await expect(svc.update(me('thom'), it.id, { estimateMinutes: 20_000 })).rejects.toThrow('How long is between 0 and 168 hours (one week)');
    expect(db.marketingContentItem.rows[0].estimateMinutes).toBe(150);
    expect((await svc.update(me('thom'), it.id, { estimateMinutes: null })).estimateMinutes).toBeNull();
  });

  it('My duties adds the hours up: once per item, never for approving or a tag', () => {
    const base = { publishAt: null, designDueOn: null, section: 'post', taggedIds: [] as string[] };
    const items: DutyItem[] = [
      // Thom writes and designs it: two lines, its time once
      { ...base, id: 'a', title: 'A', status: 'draft', ownerId: 'thom', designerId: null, approverId: 'boss', copyDueOn: dateColumn('2027-01-05'), estimateMinutes: 120 },
      { ...base, id: 'b', title: 'B', status: 'waiting_approval', ownerId: 'pook', designerId: null, approverId: 'thom', copyDueOn: null, publishAt: new Date('2027-01-06T03:00:00Z'), estimateMinutes: 60 },
      { ...base, id: 'c', title: 'C', status: 'draft', ownerId: 'pook', designerId: null, approverId: 'boss', copyDueOn: dateColumn('2027-01-06'), taggedIds: ['thom'], estimateMinutes: 30 },
      { ...base, id: 'd', title: 'D', status: 'draft', ownerId: 'thom', designerId: 'pook', approverId: 'boss', copyDueOn: dateColumn('2027-01-06'), estimateMinutes: null },
    ];
    const duties = dutiesOf('thom', items, '2027-01-04', { tagged: true });
    const of = (id: string) => duties.filter((d) => d.itemId === id).map((d) => [d.kind, d.minutes]);
    expect(of('a')).toEqual([['write_copy', 120], ['design', undefined]]);
    expect(of('b')).toEqual([['approve', undefined]]);
    expect(of('c')).toEqual([['tagged', undefined]]);
    expect(of('d')).toEqual([['write_copy', null]]);
    const v = timeView(duties, { kind: 'week', from: '2027-01-04', to: '2027-01-10' });
    expect(v.minutes).toBe(120);
    expect(v.noTime).toBe(1);
    // A's design has no day of its own (nor a publish day): it waits under "No due day" in the month
    expect(v.days.find((d) => d.day === '2027-01-05')).toEqual({ day: '2027-01-05', count: 1, minutes: 120 });
    expect(v.days.find((d) => d.day === '2027-01-06')).toEqual({ day: '2027-01-06', count: 3, minutes: 0 });
  });

  it('the duties endpoint sends the hours; the page shows them beside the counts and under the week\'s bars', async () => {
    const { svc } = setup();
    await svc.create(me('freya'), { title: 'Reel', ownerId: 'thom', copyDueOn: today(), estimateMinutes: 90 });
    const d = await svc.duties(me('thom'), undefined, 'today');
    expect(d.time).toMatchObject({ count: 1, minutes: 90, noTime: 0 });
    const duties = WEB('pages', 'marketing', 'ContentDuties.tsx');
    expect(duties).toContain('${hoursText(t.minutes)}${t.noTime ? ` (${t.noTime} without a time)` : \'\'}');
    // under each day's bar, now on the sliding day strip (2027-01-02)
    expect(WEB('pages', 'marketing', 'ContentDayStrip.tsx')).toContain('hoursText(d.minutes).replace(');
  });

  it('the item asks "How long (hours)" and sends minutes', () => {
    expect(minutesOfHours('1.5')).toBe(90);
    expect(minutesOfHours(' 2,5 ')).toBe(150);
    expect(minutesOfHours('')).toBeNull();
    expect(minutesOfHours('abc')).toBe('abc'); // sent as typed: the server says what is wrong
    expect(hoursOfMinutes(90)).toBe('1.5');
    expect(hoursOfMinutes(null)).toBe('');
    expect(hoursText(90)).toBe('≈ 1.5 h');
    expect(hoursText(45)).toBe('≈ 45 min');
    const dialog = WEB('pages', 'marketing', 'ContentItemDialog.tsx');
    expect(dialog).toContain('label="How long (hours)"');
    expect(dialog).toContain('estimateMinutes: minutesOfHours(f.estimateHours)');
    expect(dialog).toContain('estimateHours: hoursOfMinutes(it?.estimateMinutes)');
  });

  it('the column is in the schema, named as the approved ALTER names it', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    expect(schema).toMatch(/estimateMinutes\s+Int\?\s+@map\("estimate_minutes"\)/);
  });
});

// ── Email as its own channel (owner, 2026-12-31: "Yes, add Email") ───────────────────────────────

describe('Email is its own channel', () => {
  it('on the list, with no link to paste when it is sent', () => {
    expect(CHANNELS).toContain('email');
    expect(CHANNEL_LABEL.email).toBe('Email');
    expect(ONLINE).not.toContain('email');
    expect(missingFor('publish', { ...card({ status: 'approved', channels: ['email'] }) })).toBeNull();
    // NEGATIVE: an online channel beside it still needs the link
    expect(missingFor('publish', { ...card({ status: 'approved', channels: ['email', 'facebook'] }) })).not.toBeNull();
  });

  it('the page knows the same channels have no link', () => {
    expect([...NO_LINK_CHANNELS].sort()).toEqual(CHANNELS.filter((c) => !(ONLINE as readonly string[]).includes(c)).sort());
    expect(needsLink(['email'])).toBe(false);
    expect(needsLink(['email', 'line'])).toBe(true);
    expect(WEB('pages', 'marketing', 'ContentItemDialog.tsx')).toContain('const offlineOnly = f.channels.length > 0 && !needsLink(f.channels);');
  });

  it('items, the Board filter and the reports filter by it', async () => {
    const { svc } = setup();
    expect((await svc.meta(me('thom'))).channels).toContainEqual({ code: 'email', name: 'Email' });
    const mail = await svc.create(me('thom'), { title: 'January newsletter', section: 'email', ownerId: 'thom', channels: ['email'], publishAt: `${addDays(today(), 3)}T10:00` });
    await svc.create(me('thom'), { title: 'Reel', ownerId: 'thom', channels: ['tiktok'], publishAt: `${addDays(today(), 3)}T10:00` });
    const list = await svc.list(me('thom'), { channel: 'email', from: today(), to: addDays(today(), 10) });
    expect(list.items.map((i: Rec) => i.id)).toEqual([mail.id]);
    const rep = await svc.reports(me('boss', 'manager'), { from: today(), to: addDays(today(), 10), channel: 'email' });
    expect(Object.keys(rep.items)).toEqual([mail.id]);
    // NEGATIVE: a code not on the list filters nothing out
    const all = await svc.reports(me('boss', 'manager'), { from: today(), to: addDays(today(), 10), channel: 'fax' });
    expect(Object.keys(all.items).length).toBe(2);
    expect(WEB('pages', 'marketing', 'ContentReports.tsx')).toContain('channel: channel || undefined');
  });
});

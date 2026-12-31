import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { MarketingContentController } from '../../src/marketing-content/marketing-content.controller';
import { ROLES_KEY } from '../../src/auth/guards';
import { bangkok } from '../../src/social-center/social-plan.rules';
import {
  SECTIONS, actionsFrom, addDays, delayProblem, dutiesOn, flowOf, missingFor, remindersFor, stepDone, type DutyItem,
} from '../../src/marketing-content/marketing-content.rules';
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
    expect(actionsFrom('copy_ready', 'post')).toEqual(['design_ready', 'cancel']);
    expect(actionsFrom('copy_ready', 'report')).toEqual(['submit', 'cancel']);
    expect(actionsFrom('copy_ready', 'seo')).toEqual(['publish', 'cancel']);
    expect(actionsFrom('draft', 'admin')).toEqual(['publish', 'cancel']);
    expect(actionsFrom('draft', 'post')).toEqual(['copy_ready', 'cancel']);
    // NEGATIVE: a post is never published before it is approved
    expect(actionsFrom('design_ready', 'post')).not.toContain('publish');
    expect(actionsFrom('copy_ready', 'report')).not.toContain('publish');
    // a decision already asked for can still be made, whatever the type became since
    expect(actionsFrom('waiting_approval', 'seo')).toEqual(['approve', 'ask_changes', 'cancel']);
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
    expect(missingFor('submit', { ...base, section: 'post', status: 'design_ready', category: 'project' })).toBe('Paste the Canva link or add the design file first');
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
    expect(v.busiest[0]).toEqual({ day: '2027-01-05', count: 2 });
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

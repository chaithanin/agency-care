import { readFileSync } from 'fs';
import { join } from 'path';
import { HomeService } from '../../src/home/home.service';
import { Face, assignPeopleIds, planAssignedBy, plansNeedingHistory, taskAssignedBy } from '../../src/home/feed-assigned.rules';

/**
 * Home feed: who assigned the work (owner, 2026-12-15: "each task or activity card should show who
 * assigned it, or that it was auto-assigned"). The cards showed only the person doing it.
 *
 * What these tests hold:
 *  - a task says how it was made (`type`: ai / auto / manual) and, made by hand, by whom - by a User
 *    id or an Employee id, as the screens store either;
 *  - a plan's report, check-in and History cards answer as the Visits page's "Planned by" does: the
 *    plan's maker, else its History "create" row, else "Auto-assigned" for the generators' plans;
 *  - a plan nobody can say about (most made before 12 December) shows nothing, never a guess;
 *  - the answer costs at most three reads for the whole page, and only for the cards shown.
 */

const WHO = new Map<string, Face>([
  ['u-anna', { name: 'Anna', photoUrl: 'anna.jpg' }],
  ['e-anna', { name: 'Anna', photoUrl: 'anna.jpg' }],
  ['u-phak', { name: 'Phak', photoUrl: null }],
]);

describe('a task', () => {
  it('made by the AI planner or by the system says so, whoever is named as its maker', () => {
    expect(taskAssignedBy({ type: 'ai', createdById: 'u-anna' }, WHO)).toMatchObject({ how: 'ai', label: 'Assigned by AI' });
    expect(taskAssignedBy({ type: 'auto', createdById: 'u-anna' }, WHO)).toMatchObject({ how: 'auto', label: 'Auto-assigned' });
    expect(taskAssignedBy({ type: 'auto' }, WHO)).toMatchObject({ how: 'auto', label: 'Auto-assigned' });
  });

  it('made by hand names its maker, kept as a User id or an Employee id', () => {
    expect(taskAssignedBy({ type: 'manual', createdById: 'u-anna', assignedToId: 'e-phak' }, WHO))
      .toEqual({ how: 'person', label: 'Assigned by Anna', name: 'Anna', photo: 'anna.jpg' });
    expect(taskAssignedBy({ type: 'manual', createdById: 'e-anna', assignedToId: 'e-phak' }, WHO)).toMatchObject({ label: 'Assigned by Anna' });
  });

  it('handed to oneself reads "Self-assigned", by either id', () => {
    expect(taskAssignedBy({ type: 'manual', createdById: 'e-phak', assignedToId: 'e-phak' }, WHO)).toMatchObject({ how: 'self', label: 'Self-assigned' });
    expect(taskAssignedBy({ type: 'manual', createdById: 'u-phak', assignedToId: 'e-phak', assigneeUserId: 'u-phak' }, WHO)).toMatchObject({ how: 'self', name: 'Phak' });
  });

  it('no maker, or a maker whose name is gone, says nothing (negative)', () => {
    expect(taskAssignedBy({ type: 'manual', createdById: null, assignedToId: 'e-phak' }, WHO)).toBeNull();
    expect(taskAssignedBy({ type: 'manual', createdById: 'u-left', assignedToId: 'e-phak' }, WHO)).toBeNull();
  });
});

describe('a plan (its report, its check-in, its History card)', () => {
  it('its maker, from the plan itself', () => {
    expect(planAssignedBy({ createdById: 'u-anna', ownerUserId: 'u-phak' }, null, WHO)).toMatchObject({ how: 'person', label: 'Assigned by Anna' });
    expect(planAssignedBy({ createdById: 'u-phak', ownerUserId: 'u-phak' }, null, WHO)).toMatchObject({ how: 'self' });
  });

  it('an older plan: the user on its History "create" row', () => {
    expect(planAssignedBy({ createdById: null, ownerUserId: 'u-phak' }, 'u-anna', WHO)).toMatchObject({ label: 'Assigned by Anna' });
  });

  it('a plan the generators wrote is auto-assigned', () => {
    expect(planAssignedBy({ note: '[Yearly 2026] Visit 1/4' }, null, WHO)).toMatchObject({ how: 'auto', label: 'Auto-assigned' });
    expect(planAssignedBy({ note: 'AI auto-plan for week 50' }, null, WHO)).toMatchObject({ how: 'auto' });
  });

  it('a plan nobody can say about shows nothing, not a guess (negative)', () => {
    expect(planAssignedBy({ createdById: null, note: 'Bring the brochure', ownerUserId: 'u-phak' }, null, WHO)).toBeNull();
    expect(planAssignedBy({}, undefined, WHO)).toBeNull();
  });

  it('only plans that name no maker are looked up in History, and only names are read that are needed', () => {
    const sources = [
      { kind: 'plan' as const, planId: 'p1', createdById: 'u-anna' },
      { kind: 'plan' as const, planId: 'p2', createdById: null },
      { kind: 'plan' as const, planId: 'p2', createdById: null },
      { kind: 'task' as const, type: 'auto', createdById: 'u-system' },
      { kind: 'task' as const, type: 'manual', createdById: 'e-anna' },
    ];
    expect(plansNeedingHistory(sources)).toEqual(['p2']);
    expect(assignPeopleIds(sources, new Map([['p2', 'u-phak']])).sort()).toEqual(['e-anna', 'u-anna', 'u-phak']);
  });
});

type Row = Record<string, any>;
const at = (iso: string) => new Date(iso);
const MANAGER = { id: 'u-viewer', role: 'manager' } as never;

function service() {
  const asked: { model: string; op: string; args: Row }[] = [];
  const tasks = [
    { id: 't1', title: 'Send the price list', status: 'pending', type: 'manual', createdById: 'u-anna', assignedToId: 'e-phak', updatedAt: at('2026-12-14T03:00:00Z'), doneAt: null, assignedTo: { name: 'Phak', userId: 'u-phak', user: { photoUrl: null } }, agency: { name: 'Siam Homes' } },
    { id: 't2', title: 'Deal follow-up', status: 'pending', type: 'auto', createdById: null, assignedToId: 'e-phak', updatedAt: at('2026-12-14T02:00:00Z'), doneAt: null, assignedTo: { name: 'Phak', userId: 'u-phak', user: { photoUrl: null } }, agency: null },
  ];
  const plan = (id: string, over: Row = {}) => ({ id, createdById: null, note: null, workflowTemplate: 'routine_visit', agency: { name: 'Siam Homes' }, employee: { name: 'Phak', userId: 'u-phak', user: { photoUrl: null } }, ...over });
  const reports = [
    { id: 'r1', createdAt: at('2026-12-14T01:00:00Z'), summary: 'Met the owner', visitPlan: plan('p1', { createdById: 'u-anna' }) },
    { id: 'r2', createdAt: at('2026-12-14T00:30:00Z'), summary: 'Old plan', visitPlan: plan('p2') },
    { id: 'r3', createdAt: at('2026-12-14T00:20:00Z'), summary: 'Older plan', visitPlan: plan('p3') },
  ];
  const answer: Record<string, (a: Row) => unknown> = {
    'task.findMany': () => tasks,
    'visitReport.findMany': () => reports,
    // History: p2 was made by Anna; nothing for p3
    'auditLog.findMany': (a) => (a.where?.action === 'create' ? [{ entityId: 'p2', userId: 'u-anna' }].filter((r) => a.where.entityId.in.includes(r.entityId)) : []),
    'user.findMany': (a) => [{ id: 'u-anna', name: 'Anna', photoUrl: 'anna.jpg' }].filter((u) => a.where?.id?.in?.includes(u.id)),
    'employee.findMany': () => [],
  };
  const prisma = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args: Row) => {
        asked.push({ model, op, args });
        const f = answer[`${model}.${op}`];
        return f ? f(args) : op === 'count' ? 0 : op.endsWith('Many') ? [] : null;
      },
    }),
  });
  return { svc: new HomeService(prisma as never, {} as never, {} as never), asked };
}

describe('HomeService.feed', () => {
  it('each task and activity card says who assigned it; a plan nobody can say about has no line', async () => {
    const { svc } = service();
    const feed = await svc.feed(MANAGER, {});
    const card = (id: string) => feed.find((p: Row) => p.id === id);
    expect(card('task-t1').assignedBy).toEqual({ how: 'person', label: 'Assigned by Anna', name: 'Anna', photo: 'anna.jpg' });
    expect(card('task-t2').assignedBy).toMatchObject({ how: 'auto', label: 'Auto-assigned' });
    expect(card('vr-r1').assignedBy).toMatchObject({ label: 'Assigned by Anna' });
    expect(card('vr-r2').assignedBy).toMatchObject({ label: 'Assigned by Anna' }); // from History
    expect(card('vr-r3').assignedBy).toBeNull();
    // the lookup's own bookkeeping does not reach the page
    for (const p of feed) expect(p).not.toHaveProperty('assign');
  });

  it('three reads for the whole page: History for the plans without a maker, then users and employees', async () => {
    const { svc, asked } = service();
    await svc.feed(MANAGER, {});
    const history = asked.filter((x) => x.model === 'auditLog' && x.args.where?.action === 'create');
    expect(history).toHaveLength(1);
    expect(history[0].args.where.entityId.in.sort()).toEqual(['p2', 'p3']);
    expect(asked.filter((x) => x.model === 'user' && x.op === 'findMany')).toHaveLength(1);
    expect(asked.filter((x) => x.model === 'employee' && x.op === 'findMany')).toHaveLength(1);
  });

  it('only the cards shown are looked up', async () => {
    const { svc, asked } = service();
    await svc.feed(MANAGER, { limit: '1' });
    // the newest card is t1, made by Anna: no plan needs its History
    expect(asked.filter((x) => x.model === 'auditLog' && x.args.where?.action === 'create')).toHaveLength(0);
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'HomePage.tsx'), 'utf8');

  it('draws the line on the card, and only when the server sent one', () => {
    expect(page).toContain('{p.assignedBy && <AssignedByChip by={p.assignedBy} />}');
    expect(page).toMatch(/function AssignedByChip\(\{ by \}: \{ by: AssignedBy \}\)/);
  });

  it('the search finds a card by who assigned it', () => {
    expect(page).toContain('p.assignedBy?.label');
  });
});

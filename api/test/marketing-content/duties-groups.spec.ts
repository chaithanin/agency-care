import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { addDays, dutiesOf, type DutyItem } from '../../src/marketing-content/marketing-content.rules';
import {
  DUTY_GROUPS, GROUP_LABEL, GROUP_REFUSED, groupDuties, groupPeople, isDutyGroup, mayViewGroup,
} from '../../src/marketing-content/marketing-team.rules';
import { ledTeamOf } from '../../src/common/customer-sight';
import { bangkok } from '../../src/social-center/social-plan.rules';
import { ALL_STEPS, QUICK_CHIPS, filterDuties, filterOn, isQuickKey, planOfDay, quickMatches, waitsForDesign } from '../../../web/src/pages/marketing/dutiesLook';
import { WHO_GROUPS, dutiesParams, groupOfWho, whoFilter, whoOfGroup, whoOptions, whoValue } from '../../../web/src/pages/marketing/dutiesWho';
import type { Duty } from '../../../web/src/pages/marketing/contentPlanner';

/**
 * My duties for a group, and the quick chips (owner, 2027-01-02, a screenshot of My duties with the
 * "Whose duties" picker marked: "Here add option to add all or team or marketing team or me or task
 * that is assignment someone. Option to search by filter due . For approval. Approved. For design..
 * also add option to search there"). His choices: All · Team · Marketing team · Me · one person, with a
 * search; Team is "People I lead"; Due is "Due today + late"; the groups are for "Managers + leaders".
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const page = WEB('pages', 'marketing', 'ContentDuties.tsx');

// ── the in-memory Prisma (as in content-team.spec.ts) ───────────────────────────────────────────
type Rec = Record<string, any>;
function matches(row: Rec, where: Rec | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'AND') return (cond as Rec[]).every((c) => matches(row, c));
    if (k === 'OR') return (cond as Rec[]).some((c) => matches(row, c));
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
        case 'contains': return typeof v === 'string' && v.toLowerCase().includes(String(x).toLowerCase());
        case 'mode': return true;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
let seq = 0;
function table(rows: Rec[] = []) {
  return {
    rows,
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x.id === where.id); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec = {}) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => { const row = { id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], channels: [], ...data }; rows.push(row); return row; },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; Object.assign(r, data); return r; },
    updateMany: async () => ({ count: 0 }),
    groupBy: async () => [],
  };
}
// made-up people: Freya is the Marketing manager; Thom and Pook are marketing; Boss is a manager who
// leads the sales team (Sai and Mek); Nok is a seller who designs one banner
const USERS = [
  { id: 'freya', name: 'Freya', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'thom', name: 'Thom', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'pook', name: 'Pook', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'sai', name: 'Sai', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'mek', name: 'Mek', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'nok', name: 'Nok', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
];
function setup() {
  const db: Rec = {
    marketingContentItem: table(), marketingContentPlan: table(), marketingApproval: table(), marketingContentStep: table(),
    marketingRoleHolder: table([{ id: 'h0', role: 'marketing_manager', userId: 'freya', fromAt: new Date('2026-12-31T02:00:00Z'), toAt: null }]),
    attachment: table(), taskComment: table(), auditLog: table(), user: table(USERS.map((u) => ({ ...u }))), masterData: table(), marketingBudget: table(),
    employee: table([
      { id: 'e-boss', userId: 'boss', name: 'Khun Boss', teamId: null, isActive: true, position: 'manager' },
      { id: 'e-sai', userId: 'sai', name: 'Sai', teamId: 't-sales', isActive: true, position: 'sales' },
      { id: 'e-mek', userId: 'mek', name: 'Mek', teamId: 't-sales', isActive: true, position: 'sales' },
      { id: 'e-gone', userId: 'gone', name: 'Gone', teamId: 't-sales', isActive: false, position: 'sales' },
      { id: 'e-nok', userId: 'nok', name: 'Nok', teamId: 't-other', isActive: true, position: 'sales' },
    ]),
    team: table([
      { id: 't-sales', name: 'Sales A', leaderId: 'e-boss', isActive: true },
      { id: 't-other', name: 'Sales B', leaderId: 'e-someone', isActive: true },
    ]),
  };
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const notif = { createInAppFor: jest.fn(async () => ({ id: 'n' })) };
  return { db, svc: new MarketingContentService(db as any, { log: jest.fn(async () => undefined) } as any, notif as any) };
}
const me = (id: string, role = 'marketing', employeeId?: string) =>
  ({ id, name: USERS.find((u) => u.id === id)?.name ?? id, role, activeRole: role, additionalRoles: [], isImpersonated: false, email: '', employeeId }) as any;
const today = () => bangkok(Date.now()).day;

// ── the rules ───────────────────────────────────────────────────────────────────────────────────

describe('the groups and who may see them', () => {
  it('are All, Team and Marketing team', () => {
    expect([...DUTY_GROUPS]).toEqual(['all', 'team', 'marketing']);
    expect(GROUP_LABEL).toEqual({ all: 'All', team: 'Team', marketing: 'Marketing team' });
    expect(isDutyGroup('team')).toBe(true);
    expect(isDutyGroup('everyone')).toBe(false);
  });

  it('managers and the Marketing manager may see a group; anyone else is told why', () => {
    const holders = { marketing_manager: 'freya' };
    expect(mayViewGroup({ id: 'boss', role: 'manager' }, holders)).toBeNull();
    expect(mayViewGroup({ id: 'a', role: 'admin' }, holders)).toBeNull();
    expect(mayViewGroup({ id: 'freya', role: 'marketing' }, holders)).toBeNull();
    expect(mayViewGroup({ id: 'thom', role: 'marketing' }, holders)).toBe(GROUP_REFUSED);
    expect(GROUP_REFUSED).toContain('Only managers and the Marketing manager');
    expect(mayViewGroup({ id: '', role: 'manager' }, holders)).toBe('Sign in first');
  });

  it('each group\'s people, once each', () => {
    const items = [
      { ownerId: 'thom', designerId: 'pook', approverId: 'boss', taggedIds: ['nok'] },
      { ownerId: 'thom', designerId: null, approverId: null, taggedIds: null },
    ];
    expect(groupPeople('all', { items, marketing: [], holders: {}, led: [] })).toEqual(['thom', 'pook', 'boss', 'nok']);
    expect(groupPeople('marketing', { items, marketing: ['thom', 'pook'], holders: { marketing_manager: 'freya', video_creation: 'thom' }, led: [] })).toEqual(['thom', 'pook', 'freya']);
    expect(groupPeople('team', { items, marketing: ['thom'], holders: { marketing_manager: 'freya' }, led: ['sai', 'mek'] })).toEqual(['sai', 'mek']);
  });

  it('a group\'s duties are each person\'s, each line saying whose; late first', () => {
    const it = (id: string, o: Partial<DutyItem>): DutyItem => ({
      id, title: id, status: 'draft', ownerId: 'thom', designerId: 'pook', approverId: null, publishAt: null, copyDueOn: null, designDueOn: null, section: 'post', ...o,
    });
    const items = [it('a', { copyDueOn: new Date('2027-01-05T00:00:00Z'), designDueOn: new Date('2027-01-06T00:00:00Z') }), it('late', { copyDueOn: new Date('2026-12-20T00:00:00Z') })];
    const d = groupDuties(['thom', 'pook'], items, '2027-01-02');
    expect(d.map((x) => `${x.userId}:${x.itemId}:${x.kind}`)).toEqual(['thom:late:write_copy', 'thom:a:write_copy', 'pook:a:design', 'pook:late:design']);
    expect(d.filter((x) => x.userId === 'thom').map(({ userId, ...x }) => x)).toEqual(dutiesOf('thom', items, '2027-01-02', { tagged: true }));
  });
});

describe('the people a leader leads (common/customer-sight.ts)', () => {
  it('are the active members of the active teams whose leader is set to them', async () => {
    const { db } = setup();
    db.team.rows.push({ id: 't-closed', name: 'Old', leaderId: 'e-boss', isActive: false });
    db.employee.rows.push({ id: 'e-old', userId: 'old', name: 'Old', teamId: 't-closed', isActive: true });
    const led = await ledTeamOf(db as any, 'e-boss');
    expect(led.teamIds).toEqual(['t-sales']);
    expect(led.members.map((m) => m.userId).sort()).toEqual(['mek', 'sai']);
    expect(await ledTeamOf(db as any, 'e-nok')).toEqual({ teamIds: [], members: [] });
  });
});

// ── the service ─────────────────────────────────────────────────────────────────────────────────

describe('the duties route for a group', () => {
  async function work(svc: MarketingContentService) {
    await svc.create(me('freya'), { title: 'Sea view', ownerId: 'thom', designerId: 'pook', copyDueOn: today() });
    await svc.create(me('freya'), { title: 'Price list', ownerId: 'pook', copyDueOn: addDays(today(), -3) });
    await svc.create(me('boss', 'manager'), { title: 'Sales banner', ownerId: 'sai', copyDueOn: addDays(today(), 2) });
    await svc.create(me('boss', 'manager'), { title: 'Other team', ownerId: 'nok', copyDueOn: addDays(today(), 2) });
  }

  it('All: everyone with marketing work, each duty saying whose, the people named', async () => {
    const { svc } = setup();
    await work(svc);
    const d: Rec = await svc.duties(me('boss', 'manager'), undefined, 'week', undefined, 'all');
    expect(d.person).toBeNull();
    expect(d.group).toMatchObject({ who: 'all', label: 'All' });
    expect(d.group!.people.map((p: Rec) => p.id).sort()).toEqual(['nok', 'pook', 'sai', 'thom']);
    const lines = [...d.overdue, ...d.dueToday, ...d.upcoming, ...d.later].map((x: Rec) => `${x.userId}:${x.title}`);
    expect(lines).toEqual(expect.arrayContaining(['pook:Price list', 'thom:Sea view', 'sai:Sales banner', 'nok:Other team']));
    expect(d.time.late).toBe(1);
    expect(d.time.list[0]).toMatchObject({ title: 'Price list', userId: 'pook', overdue: true });
  });

  it('Marketing team: the marketing staff and the marketing position holders, not the sellers', async () => {
    const { svc } = setup();
    await work(svc);
    const d: Rec = await svc.duties(me('freya'), undefined, 'week', undefined, 'marketing');
    expect(d.group!.people.map((p: Rec) => p.id).sort()).toEqual(['freya', 'pook', 'thom']);
    expect(d.time.list.map((x: Rec) => x.userId)).not.toContain('sai');
  });

  it('Team: the people I lead - the members of the team whose leader is me', async () => {
    const { svc } = setup();
    await work(svc);
    const d: Rec = await svc.duties(me('boss', 'manager', 'e-boss'), undefined, 'week', undefined, 'team');
    expect(d.group!.people.map((p: Rec) => p.id).sort()).toEqual(['mek', 'sai']);
    expect(new Set([...d.overdue, ...d.dueToday, ...d.upcoming, ...d.later].map((x: Rec) => `${x.userId}:${x.title}`))).toEqual(new Set(['sai:Sales banner']));
    // a manager who leads no team: nobody
    const none: Rec = await svc.duties(me('freya'), undefined, 'week', undefined, 'team');
    expect(none.group!.people).toEqual([]);
    expect(none.time.count).toBe(0);
  });

  it('someone who may not see a group is refused in words; a group that is not one, too', async () => {
    const { svc } = setup();
    await expect(svc.duties(me('thom'), undefined, 'week', undefined, 'all')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.duties(me('thom'), undefined, 'week', undefined, 'marketing')).rejects.toThrow(GROUP_REFUSED);
    await expect(svc.duties(me('boss', 'manager'), undefined, 'week', undefined, 'everyone')).rejects.toBeInstanceOf(BadRequestException);
    // their own stays open to them, exactly as before
    const own: Rec = await svc.duties(me('thom'), undefined, 'week');
    expect(own).not.toHaveProperty('group');
  });

  it('the strip\'s days work for a group too', async () => {
    const { svc } = setup();
    await work(svc);
    const d: Rec = await svc.duties(me('boss', 'manager'), undefined, 'week', { from: addDays(today(), -7), to: addDays(today(), 7) }, 'all');
    expect(d.strip!.duties.map((x: Rec) => `${x.userId}:${x.title}`)).toEqual(['pook:Price list', 'thom:Sea view', 'nok:Other team', 'sai:Sales banner']);
    await expect(svc.duties(me('boss', 'manager'), undefined, 'week', { from: 'x' }, 'all')).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── the quick chips (web/src/pages/marketing/dutiesLook.ts) ─────────────────────────────────────

const duty = (o: Partial<Duty> & { itemId: string }): Duty => ({
  title: o.itemId, status: 'draft', kind: 'write_copy', label: 'Write the copy', due: null, overdue: false, today: false, ...o,
});

describe('the quick chips', () => {
  const list = [
    duty({ itemId: 'today', due: '2027-01-02', today: true }),
    duty({ itemId: 'late', due: '2026-12-30', overdue: true }),
    duty({ itemId: 'later', due: '2027-01-09' }),
    duty({ itemId: 'approve', status: 'waiting_approval', kind: 'approve', label: 'Approve it' }),
    duty({ itemId: 'waits', status: 'waiting_approval', kind: 'tagged', label: 'Tagged · waits for the approver' }),
    duty({ itemId: 'approved', status: 'approved', kind: 'publish', label: 'Publish it' }),
    duty({ itemId: 'design', status: 'draft', kind: 'design', label: 'Make the design', section: 'post' }),
    duty({ itemId: 'copyready', status: 'copy_ready', kind: 'tagged', label: 'Tagged · waits for the design', section: 'post' }),
    duty({ itemId: 'changes', status: 'changes_asked', kind: 'fix_changes', label: 'Make the changes', section: 'video' }),
    duty({ itemId: 'seo', status: 'copy_ready', kind: 'tagged', label: 'Tagged · waits for publishing', section: 'seo' }),
  ];
  const steps: Record<string, string[]> = { seo: ['write_copy', 'publish'], video: ['write_copy', 'design', 'send_for_approval', 'approve', 'publish'] };
  const stepsOf = (s: string | undefined) => (s && steps[s]) || ALL_STEPS;
  const ids = (quick: string[]) => list.filter((d) => quickMatches(d, quick, stepsOf)).map((d) => d.itemId);

  it('are Due, For approval, Approved and For design', () => {
    expect(QUICK_CHIPS.map((c) => c.label)).toEqual(['Due', 'For approval', 'Approved', 'For design']);
    expect(isQuickKey('due')).toBe(true);
    expect(isQuickKey('late')).toBe(false);
  });

  it('Due is due today or late', () => {
    expect(ids(['due'])).toEqual(['today', 'late']);
  });

  it('For approval: waiting for approval, or theirs to approve; Approved: approved', () => {
    expect(ids(['approval'])).toEqual(['approve', 'waits']);
    expect(ids(['approved'])).toEqual(['approved']);
  });

  it('For design: their design step, or an item whose design is next (not a type with no design)', () => {
    expect(ids(['design'])).toEqual(['design', 'copyready', 'changes']);
    expect(waitsForDesign('draft', ['design', 'send_for_approval'])).toBe(true);
    expect(waitsForDesign('draft', ALL_STEPS)).toBe(false);
    expect(waitsForDesign('copy_ready', ['write_copy', 'publish'])).toBe(false);
    expect(waitsForDesign('waiting_approval', ALL_STEPS)).toBe(false);
  });

  it('several on is any of them; none on keeps all', () => {
    expect(ids(['due', 'approved'])).toEqual(['today', 'late', 'approved']);
    expect(ids([])).toHaveLength(list.length);
  });

  it('go with the search and the other filters, and count as one filter on', () => {
    const f = { q: '', stage: '', type: '', project: '' };
    expect(filterDuties(list, { ...f, quick: ['due'] }, (c) => c, stepsOf).map((d) => d.itemId)).toEqual(['today', 'late']);
    expect(filterDuties(list, { ...f, q: 'late', quick: ['due'] }, (c) => c, stepsOf).map((d) => d.itemId)).toEqual(['late']);
    expect(filterDuties(list, { ...f, quick: ['design'], type: 'post' }, (c) => c, stepsOf).map((d) => d.itemId)).toEqual(['design', 'copyready']);
    expect(filterOn({ ...f, quick: ['due', 'design'] })).toBe(1);
    expect(filterOn({ ...f, quick: [] })).toBe(0);
  });

  it('a group\'s day marks the cards of anyone in it', () => {
    const item = (id: string, owner: string) => ({ id, title: id, status: 'approved', publishDay: '2027-01-02', publishTime: null, category: 'brand', owner: { id: owner }, designer: null, approver: null, tagged: [] });
    const p = planOfDay([item('a', 'thom'), item('b', 'sai')], [], '2027-01-02', ['thom', 'pook']);
    expect(p.out.map((x) => `${x.item.id}:${x.mine}`)).toEqual(['a:true', 'b:false']);
  });
});

// ── "Whose duties" (web/src/pages/marketing/dutiesWho.ts) ───────────────────────────────────────

describe('Whose duties', () => {
  const people = [
    { id: 'boss', name: 'Khun Boss', photoUrl: null, team: false },
    { id: 'thom', name: 'Thom', photoUrl: 'thom.jpg', team: true },
    { id: 'freya', name: 'Freya', photoUrl: null, team: true },
  ];

  it('offers All, Team, Marketing team, Me, then each person, to those who may see a group', () => {
    const o = whoOptions(people, 'freya', true);
    expect(o.map((x) => x.label)).toEqual(['All', 'Team', 'Marketing team', 'Me', 'Thom', 'Khun Boss']);
    expect(o.map((x) => x.value)).toEqual(['@all', '@team', '@marketing', '', 'thom', 'boss']);
    expect(o[3]).toMatchObject({ kind: 'me', sub: 'Freya', person: { id: 'freya' } });
    expect(o[4]).toMatchObject({ kind: 'person', sub: 'Marketing', person: { photoUrl: 'thom.jpg' } });
    expect(WHO_GROUPS.find((g) => g.key === 'team')!.sub).toBe('The people you lead');
  });

  it('others see Me and the people, as before', () => {
    expect(whoOptions(people, 'thom', false).map((x) => x.label)).toEqual(['Me', 'Freya', 'Khun Boss']);
  });

  it('searches by any words of a name', () => {
    const o = whoOptions(people, 'freya', true);
    expect(whoFilter(o, 'boss').map((x) => x.value)).toEqual(['boss']);
    expect(whoFilter(o, 'khun b').map((x) => x.value)).toEqual(['boss']);
    expect(whoFilter(o, 'team').map((x) => x.value)).toEqual(['@team', '@marketing']);
    expect(whoFilter(o, '')).toHaveLength(o.length);
  });

  it('a group is kept as @all, @team, @marketing; what the route is asked follows', () => {
    expect(groupOfWho('@team')).toBe('team');
    expect(groupOfWho('thom')).toBeNull();
    expect(groupOfWho('@nobody')).toBeNull();
    expect(whoOfGroup('all')).toBe('@all');
    expect(dutiesParams('@marketing', 'freya')).toEqual({ who: 'marketing' });
    expect(dutiesParams('', 'freya')).toEqual({ userId: 'freya' });
    expect(dutiesParams('thom', 'freya')).toEqual({ userId: 'thom' });
  });

  it('the choice on screen: a person from elsewhere is named by the reply; a group not allowed reads as Me', () => {
    const o = whoOptions(people, 'thom', false);
    expect(whoValue(o, 'nok', { id: 'nok', name: 'Nok', photoUrl: null })).toMatchObject({ value: 'nok', label: 'Nok' });
    expect(whoValue(o, '@all').kind).toBe('me');
    expect(whoValue(o, '').kind).toBe('me');
  });
});

describe('the My duties page', () => {
  it('"Whose duties" is a search with faces: All, Team, Marketing team, Me, then each person', () => {
    expect(page).toContain('<Autocomplete');
    expect(page).toContain('label="Whose duties" placeholder="Type a name to search"');
    expect(page).toContain('filterOptions={(opts, { inputValue }) => whoFilter(opts, inputValue)}');
    expect(page).toContain('const whoChoices = useMemo(() => whoOptions(meta.people, meId, canGroups), [meta.people, meId, canGroups]);');
    expect(page).toContain('const canGroups = !!meta.viewerLeads || !!meta.viewerIsManager;');
    expect(page).toContain('<StaffName name={o.kind === \'me\' ? o.person?.name ?? \'Me\' : o.label} userId={o.person?.id} photoUrl={o.person?.photoUrl} size={24}');
  });

  it('a group\'s rows show whose each duty is, with their face', () => {
    expect(page).toContain("{who && <Box sx={{ mt: 0.25 }}><StaffName name={who.name} userId={who.id} photoUrl={who.photoUrl} size={20} variant=\"caption\" /></Box>}");
    expect(page).toContain('<WhoseDuty.Provider value={group ? groupPeople : null}>');
    expect(page).toContain("api.get<DutiesResult>('/marketing-content/duties', { params: { ...whose, window: shownWin } })");
  });

  it('has the quick chips beside the filters, kept in page state, cleared with the rest', () => {
    expect(page).toContain("usePageState<string[]>('content.dutiesQuick', []);");
    expect(page).toContain('{QUICK_CHIPS.map((c) => {');
    expect(page).toContain("onClick={() => setQuick(pressed ? quick.filter((k) => k !== c.key) : [...quick, c.key])}");
    expect(page).toContain("const clear = () => { setQ(''); setStage(''); setType(''); setProject(''); setPerson(''); setQuick([]); };");
    // on the list, the strip and the calendar alike
    expect(page).toContain('const f = { q, stage, type, project, quick };');
    expect(page).toContain('const list = t ? filterDuties(t.list, f, typeName, stepsOf) : [];');
  });

  it('"Tasks I added to teams" stays as it was', () => {
    expect(page).toContain("<AssignmentIndRoundedIcon sx={{ fontSize: 18, mr: 0.5 }} />{mine ? 'Tasks I added to teams' : 'Tasks they added'}");
    expect(page).toContain('const added = useMemo(() => (plan ? addedBy(plan.items, uid) : []), [plan, uid]);');
  });
});

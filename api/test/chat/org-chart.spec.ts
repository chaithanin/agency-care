import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildOrgChart, groupOf, titleOf, type OrgPersonRow } from '../../src/chat/org-chart.rules';
import { ChatService } from '../../src/chat/chat.service';

/**
 * Employee Chat -> the organisation chart by department (owner, 2026-12-13, with a screenshot of the
 * chat's "Who you can talk to" list: "add here our organization chart design per department and when
 * we click on the photo we can send them message").
 *
 * What this proves:
 *  - people are drawn in their own department, else their job position's, else a group named after
 *    their position or role that says no department was set - nobody is left out;
 *  - inside a department the reporting lines give the shape, a department's manager leads, a boss in
 *    another department is named and not drawn, and a loop in the lines loses nobody;
 *  - the reader is in the chart as "you", online dots and counts come from the live connections,
 *    departments keep their set order and the role groups come last;
 *  - the endpoint reads only staff accounts (never an agency's) and stores nothing;
 *  - the page draws the chart and pressing a photo opens the direct conversation.
 */

const depts = [
  { id: 'd-sales', name: 'Sales', managerId: null, sortOrder: 2 },
  { id: 'd-mgmt', name: 'Management', managerId: null, sortOrder: 1 },
  { id: 'd-mkt', name: 'Marketing', managerId: 'e-mk1', sortOrder: 3 },
];

const person = (userId: string, over: Partial<OrgPersonRow> = {}, emp: Partial<NonNullable<OrgPersonRow['employee']>> | null = {}): OrgPersonRow => ({
  userId, name: userId.toUpperCase(), role: 'sales', photoUrl: null,
  employee: emp === null ? null : { id: `e-${userId}`, departmentId: null, positionDepartmentId: null, jobPosition: null, legacyPosition: 'sales', reportsToId: null, ...emp },
  ...over,
});

const chart = (people: OrgPersonRow[], online: string[] = [], me = 'zz') =>
  buildOrgChart({ departments: depts, people, online: new Set(online), me });
const flat = (nodes: any[]): string[] => nodes.flatMap((n) => [n.userId, ...flat(n.reports)]);

describe('which group a person is drawn in', () => {
  const map = new Map(depts.map((d) => [d.id, d]));

  it('their own department first, then the department of their job position', () => {
    expect(groupOf(person('a', {}, { departmentId: 'd-sales', positionDepartmentId: 'd-mkt' }), map)).toEqual({ key: 'dept:d-sales', name: 'Sales', fromDepartment: true });
    expect(groupOf(person('b', {}, { positionDepartmentId: 'd-mkt' }), map)).toEqual({ key: 'dept:d-mkt', name: 'Marketing', fromDepartment: true });
  });

  it('no department: a group by position or role, which says it is not a department', () => {
    expect(groupOf(person('c', {}, { legacyPosition: 'businessman' }), map)).toEqual({ key: 'role:Management', name: 'Management', fromDepartment: false });
    expect(groupOf(person('d', {}, { legacyPosition: 'online_sale' }), map).name).toBe('Online Sale');
    expect(groupOf(person('e', { role: 'hr' }, null), map)).toEqual({ key: 'role:HR', name: 'HR', fromDepartment: false });
    expect(groupOf(person('f', { role: 'admin' }, null), map).name).toBe('Management');
  });

  it('NEGATIVE - a department that is switched off or gone is not used', () => {
    expect(groupOf(person('g', {}, { departmentId: 'd-closed' }), map)).toMatchObject({ fromDepartment: false, name: 'Sales' });
  });
});

describe('what is written under a name', () => {
  it('job position, else the older position, else the role', () => {
    expect(titleOf(person('a', {}, { jobPosition: 'Senior Sales Executive' }))).toBe('Senior Sales Executive');
    expect(titleOf(person('b', {}, { legacyPosition: 'agency_support_manager' }))).toBe('Agency Support Manager');
    expect(titleOf(person('c', { role: 'super_admin' }, null))).toBe('IT');
  });
});

describe('the shape inside a department', () => {
  it('follows the reporting lines', () => {
    const [sales] = chart([
      person('boss', { role: 'closer' }, { departmentId: 'd-sales', legacyPosition: 'closer' }),
      person('s1', {}, { departmentId: 'd-sales', reportsToId: 'e-boss' }),
      person('s2', {}, { departmentId: 'd-sales', reportsToId: 'e-boss' }),
      person('s3', {}, { departmentId: 'd-sales', reportsToId: 'e-s1' }),
    ]);
    expect(sales.roots.map((r) => r.userId)).toEqual(['boss']);
    expect(sales.roots[0].reports.map((r) => r.userId)).toEqual(['s1', 's2']);
    expect(sales.roots[0].reports[0].reports.map((r) => r.userId)).toEqual(['s3']);
  });

  it("a department's manager leads, whether set as an employee or as an account", () => {
    const mkt = chart([
      person('mk2', { role: 'marketing' }, { departmentId: 'd-mkt' }),
      person('mk1', { role: 'marketing' }, { departmentId: 'd-mkt', reportsToId: 'e-mk2' }),
    ]).find((g) => g.name === 'Marketing')!;
    expect(mkt.name).toBe('Marketing');
    expect(mkt.roots[0].userId).toBe('mk1');
    const byUserId = buildOrgChart({ departments: [{ id: 'd-x', name: 'X', managerId: 'u2' }], people: [
      person('u1', {}, { departmentId: 'd-x' }), person('u2', {}, { departmentId: 'd-x' }),
    ], online: new Set(), me: 'zz' });
    expect(byUserId[0].roots[0].userId).toBe('u2');
  });

  it('a boss in another department is named, not drawn here', () => {
    const groups = chart([
      person('gm', { role: 'manager' }, { departmentId: 'd-mgmt', legacyPosition: null }),
      person('s1', {}, { departmentId: 'd-sales', reportsToId: 'e-gm' }),
    ]);
    const sales = groups.find((g) => g.name === 'Sales')!;
    expect(sales.roots).toMatchObject([{ userId: 's1', reportsToOutside: 'GM', reports: [] }]);
  });

  it('without reporting lines, the most senior lead, then by name', () => {
    const [sales] = chart([
      person('zed', {}, { departmentId: 'd-sales' }),
      person('amy', {}, { departmentId: 'd-sales' }),
      person('cl', { role: 'closer' }, { departmentId: 'd-sales', legacyPosition: 'closer' }),
    ]);
    expect(sales.roots.map((r) => r.userId)).toEqual(['cl', 'amy', 'zed']);
  });

  it('NEGATIVE - a reporting line that loops loses nobody', () => {
    const [sales] = chart([
      person('a', {}, { departmentId: 'd-sales', reportsToId: 'e-b' }),
      person('b', {}, { departmentId: 'd-sales', reportsToId: 'e-c' }),
      person('c', {}, { departmentId: 'd-sales', reportsToId: 'e-a' }),
      person('self', {}, { departmentId: 'd-sales', reportsToId: 'e-self' }),
    ]);
    expect(flat(sales.roots).sort()).toEqual(['a', 'b', 'c', 'self']);
    expect(sales.people).toBe(4);
  });
});

describe('the reader, who is online, and the order of groups', () => {
  it('the reader is drawn as "you"; online comes from the live connections', () => {
    const [sales] = chart([
      person('me', {}, { departmentId: 'd-sales' }),
      person('s1', {}, { departmentId: 'd-sales' }),
      person('s2', {}, { departmentId: 'd-sales' }),
    ], ['s1', 'me'], 'me');
    expect(sales.online).toBe(2);
    expect(sales.roots.find((r) => r.userId === 'me')).toMatchObject({ isMe: true, online: true });
    expect(sales.roots.find((r) => r.userId === 's2')).toMatchObject({ isMe: false, online: false });
  });

  it('departments in their set order, the groups for people with no department last', () => {
    const groups = chart([
      person('x', { role: 'hr' }, null),
      person('s1', {}, { departmentId: 'd-sales' }),
      person('m1', {}, { departmentId: 'd-mgmt' }),
      person('k1', {}, { departmentId: 'd-mkt' }),
    ]);
    expect(groups.map((g) => [g.name, g.fromDepartment])).toEqual([
      ['Management', true], ['Sales', true], ['Marketing', true], ['HR', false],
    ]);
  });

  it("the employee's own photo, else the account's", () => {
    const [g] = chart([
      person('p1', { photoUrl: 'https://u/1.jpg' }, { departmentId: 'd-sales', photoUrl: 'https://e/1.jpg' }),
      person('p2', { photoUrl: 'https://u/2.jpg' }, { departmentId: 'd-sales', photoUrl: null }),
    ]);
    expect(g.roots.map((r) => r.photoUrl).sort()).toEqual(['https://e/1.jpg', 'https://u/2.jpg']);
  });
});

describe('GET /chat/org-chart', () => {
  function build() {
    const calls: Record<string, any[]> = {};
    const rec = (k: string, v: unknown) => (args: any) => { (calls[k] ??= []).push(args); return Promise.resolve(v); };
    const prisma: any = {
      user: {
        findFirst: rec('user.findFirst', { id: 'me', name: 'Nina', role: 'manager' }),
        findMany: rec('user.findMany', [
          { id: 'me', name: 'Nina', role: 'manager', photoUrl: null },
          { id: 'u1', name: 'Harry', role: 'closer', photoUrl: 'https://p/h.jpg' },
        ]),
      },
      employee: { findMany: rec('employee.findMany', [
        { id: 'e1', userId: 'u1', nickname: null, photoUrl: null, departmentId: 'd1', reportsToId: 'e0', position: 'closer', jobPosition: null },
        { id: 'e0', userId: 'me', nickname: null, photoUrl: null, departmentId: 'd1', reportsToId: null, position: 'businessman', jobPosition: { name: 'Sales Manager', departmentId: 'd1' } },
      ]) },
      department: { findMany: rec('department.findMany', [{ id: 'd1', name: 'Sales', managerId: null, sortOrder: 0 }]) },
    };
    const realtime = { onlineAmong: (ids: string[]) => ids.filter((i) => i === 'u1') };
    return { chat: new ChatService(prisma, {} as never, realtime as never, {} as never), calls };
  }

  it('draws the staff by department with who is online, the reader included', async () => {
    const { chat } = build();
    const out: any = await chat.orgChart('me');
    expect(out.me).toBe('me');
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0]).toMatchObject({ name: 'Sales', people: 2, online: 1 });
    expect(out.groups[0].roots[0]).toMatchObject({ userId: 'me', isMe: true, title: 'Sales Manager' });
    expect(out.groups[0].roots[0].reports[0]).toMatchObject({ userId: 'u1', name: 'Harry', online: true, photoUrl: 'https://p/h.jpg' });
  });

  it("reads only active staff accounts - never an agency's - and only active departments", async () => {
    const { chat, calls } = build();
    await chat.orgChart('me');
    expect(calls['user.findMany'][0].where).toEqual({ isActive: true, role: { notIn: ['agency_user'] } });
    expect(calls['department.findMany'][0].where).toEqual({ isActive: true });
  });

  it('NEGATIVE - an agency account is refused, as everywhere in the chat', async () => {
    const { chat } = build();
    (chat as any).prisma.user.findFirst = () => Promise.resolve({ id: 'ag', name: 'Agency', role: 'agency_user' });
    await expect(chat.orgChart('ag')).rejects.toThrow('Employee chat is for Agency Care staff');
  });
});

describe('the page', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const page = WEB('pages', 'ChatPage.tsx');
  const chartTsx = WEB('components', 'chat', 'OrgChart.tsx');

  it('shows the chart by default, with the list one press away', () => {
    expect(page).toMatch(/localStorage\.getItem\('chat\.peopleView'\) === 'list' \? 'list' : 'chart'/);
    expect(page).toMatch(/<ToggleButton value="chart"/);
    expect(page).toMatch(/<ToggleButton value="list"/);
    expect(page).toMatch(/api\.get\('\/chat\/org-chart'\)/);
  });

  it('pressing a photo opens the direct conversation with that person', () => {
    expect(page).toMatch(/onMessage=\{\(n: OrgNode\) => void startDirect\(\{ id: n\.userId/);
    expect(chartTsx).toMatch(/<ButtonBase focusRipple disabled=\{disabled\} onClick=\{\(\) => onMessage\(node\)\}/);
  });

  it('NEGATIVE - your own card is not a button', () => {
    expect(chartTsx).toMatch(/if \(node\.isMe\) return <Box sx=\{frame\}>\{body\}<\/Box>;/);
  });

  it('the controller has the route', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'chat', 'chat.controller.ts'), 'utf8');
    expect(ctl).toMatch(/@Get\('org-chart'\)\s+orgChart\(@CurrentUser\(\) user: any\) \{\s+return this\.chat\.orgChart\(user\.id\);/);
  });
});

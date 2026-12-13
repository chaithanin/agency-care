/**
 * The organisation chart on Employee Chat (owner, 2026-12-13: "add here our organization chart design
 * per department and when we click on the photo we can send them message").
 *
 * Built from what People → Master already keeps: each employee's department, job position and direct
 * boss (`reportsToId`), and a department's own manager when one is set. Nothing new is stored.
 *
 * Which group a person is drawn in, first answer wins:
 *  1. their own department;
 *  2. the department of their job position;
 *  3. otherwise a group named after their position or role ("Sales", "Management"), marked
 *     `fromDepartment: false` so the page can say a department was not set - a chart that hid these
 *     people would be a directory with colleagues missing from it.
 *
 * Inside a group the shape comes from the reporting lines: a person whose boss is in the same group
 * is drawn under that boss; everybody else starts a branch. A department's manager, when set, leads.
 * Branches are ordered by seniority, then name. A reporting line that loops back on itself is cut
 * where it loops, so a data mistake can draw a person in the wrong place but never lose them.
 *
 * Pure: the service reads the rows, this decides the drawing.
 */

export interface OrgDepartmentRow { id: string; name: string; managerId?: string | null; sortOrder?: number | null }

export interface OrgPersonRow {
  /** The login account: what a chat is started with. */
  userId: string;
  name: string;
  role: string;
  photoUrl?: string | null;
  employee?: {
    id: string;
    nickname?: string | null;
    photoUrl?: string | null;
    departmentId?: string | null;
    /** The department of their job position, used when their own is not set. */
    positionDepartmentId?: string | null;
    jobPosition?: string | null;
    /** The older position (sales, closer, businessman ...), shown when there is no job position. */
    legacyPosition?: string | null;
    /** An Employee id. */
    reportsToId?: string | null;
  } | null;
}

export interface OrgNode {
  userId: string;
  name: string;
  nickname: string | null;
  photoUrl: string | null;
  title: string;
  online: boolean;
  isMe: boolean;
  /** The boss's name when the boss is drawn in another group; null otherwise. */
  reportsToOutside: string | null;
  reports: OrgNode[];
}

export interface OrgGroup {
  key: string;
  name: string;
  /** false: a position or role group, for people with no department set. */
  fromDepartment: boolean;
  people: number;
  online: number;
  roots: OrgNode[];
}

const POSITION_LABEL: Record<string, string> = {
  sales: 'Sales', closer: 'Closer', online_sale: 'Online Sale', agency_support: 'Agency Support',
  agency_support_manager: 'Agency Support Manager', businessman: 'Businessman',
};
const ROLE_LABEL: Record<string, string> = {
  manager: 'Manager', super_admin: 'IT', admin: 'Admin', closer: 'Closer', sales: 'Sales', hr: 'HR',
  marketing: 'Marketing', staff: 'Staff', read_only: 'Read only',
};
/** The group a person with no department falls into, by role. */
const ROLE_GROUP: Record<string, string> = {
  manager: 'Management', super_admin: 'Management', admin: 'Management', closer: 'Sales', sales: 'Sales',
  hr: 'HR', marketing: 'Marketing', staff: 'Staff', read_only: 'Staff',
};
/** Lower is more senior: who leads a branch when the reporting lines do not say. */
const SENIORITY: Record<string, number> = {
  manager: 0, super_admin: 1, admin: 1, businessman: 2, agency_support_manager: 2, closer: 3, hr: 4,
  marketing: 4, online_sale: 5, agency_support: 5, sales: 6, staff: 6, read_only: 7,
};
const rankOf = (p: OrgPersonRow) => Math.min(SENIORITY[p.role] ?? 8, SENIORITY[p.employee?.legacyPosition ?? ''] ?? 8);

/** What a person is called under their name: job position, else older position, else role. */
export function titleOf(p: OrgPersonRow): string {
  const job = (p.employee?.jobPosition ?? '').trim();
  if (job) return job;
  const legacy = p.employee?.legacyPosition ?? '';
  if (POSITION_LABEL[legacy]) return POSITION_LABEL[legacy];
  return ROLE_LABEL[p.role] ?? (p.role || 'Staff');
}

/** The group a person belongs in, and whether it is a real department. */
export function groupOf(p: OrgPersonRow, departments: Map<string, OrgDepartmentRow>): { key: string; name: string; fromDepartment: boolean } {
  const own = p.employee?.departmentId && departments.get(p.employee.departmentId);
  if (own) return { key: `dept:${own.id}`, name: own.name, fromDepartment: true };
  const viaJob = p.employee?.positionDepartmentId && departments.get(p.employee.positionDepartmentId);
  if (viaJob) return { key: `dept:${viaJob.id}`, name: viaJob.name, fromDepartment: true };
  const legacy = p.employee?.legacyPosition ?? '';
  const name = (legacy === 'businessman' || legacy === 'agency_support_manager' ? 'Management' : null)
    ?? (legacy === 'online_sale' ? 'Online Sale' : null)
    ?? (legacy === 'agency_support' ? 'Agency Support' : null)
    ?? ROLE_GROUP[p.role] ?? 'Staff';
  return { key: `role:${name}`, name, fromDepartment: false };
}

export function buildOrgChart(input: {
  departments: OrgDepartmentRow[];
  people: OrgPersonRow[];
  online: Set<string>;
  me: string;
}): OrgGroup[] {
  const departments = new Map(input.departments.map((d) => [d.id, d]));
  const byEmployee = new Map<string, OrgPersonRow>();
  for (const p of input.people) if (p.employee?.id) byEmployee.set(p.employee.id, p);
  const byUser = new Map(input.people.map((p) => [p.userId, p]));

  const groups = new Map<string, { key: string; name: string; fromDepartment: boolean; members: OrgPersonRow[] }>();
  const groupKeyOf = new Map<string, string>();
  for (const p of input.people) {
    const g = groupOf(p, departments);
    if (!groups.has(g.key)) groups.set(g.key, { ...g, members: [] });
    groups.get(g.key)!.members.push(p);
    groupKeyOf.set(p.userId, g.key);
  }

  const bossOf = (p: OrgPersonRow): OrgPersonRow | null => {
    const id = p.employee?.reportsToId;
    const boss = id ? byEmployee.get(id) : undefined;
    return boss && boss.userId !== p.userId ? boss : null;
  };

  /** A department's manager, when set and drawn in that department: an Employee id or a User id. */
  const managerOf = (key: string): string | null => {
    if (!key.startsWith('dept:')) return null;
    const m = departments.get(key.slice(5))?.managerId;
    if (!m) return null;
    const p = byEmployee.get(m) ?? byUser.get(m);
    return p && groupKeyOf.get(p.userId) === key ? p.userId : null;
  };

  const order = (head: string | null) => (a: OrgPersonRow, b: OrgPersonRow) =>
    Number(b.userId === head) - Number(a.userId === head)
    || rankOf(a) - rankOf(b)
    || (a.name || '').localeCompare(b.name || '');

  const out: OrgGroup[] = [];
  for (const g of groups.values()) {
    const head = managerOf(g.key);
    const inGroup = new Set(g.members.map((m) => m.userId));
    // The parent each person is drawn under, inside this group only. The department's manager is
    // never drawn under somebody else in their own department.
    const parent = new Map<string, string>();
    for (const m of g.members) {
      const boss = bossOf(m);
      if (boss && inGroup.has(boss.userId) && m.userId !== head) parent.set(m.userId, boss.userId);
    }
    // Cut every loop: walk up from each person; meeting yourself again means the line loops.
    for (const m of g.members) {
      const seen = new Set<string>([m.userId]);
      let cur = parent.get(m.userId);
      while (cur) {
        if (seen.has(cur)) { parent.delete(m.userId); break; }
        seen.add(cur);
        cur = parent.get(cur);
      }
    }
    const children = new Map<string, OrgPersonRow[]>();
    const roots: OrgPersonRow[] = [];
    for (const m of g.members) {
      const up = parent.get(m.userId);
      if (up) children.set(up, [...(children.get(up) ?? []), m]);
      else roots.push(m);
    }
    const sorter = order(head);
    const node = (p: OrgPersonRow): OrgNode => {
      const boss = bossOf(p);
      return {
        userId: p.userId,
        name: p.name,
        nickname: p.employee?.nickname ?? null,
        photoUrl: p.employee?.photoUrl || p.photoUrl || null,
        title: titleOf(p),
        online: input.online.has(p.userId),
        isMe: p.userId === input.me,
        reportsToOutside: !parent.has(p.userId) && boss && !inGroup.has(boss.userId) ? boss.name : null,
        reports: (children.get(p.userId) ?? []).sort(sorter).map(node),
      };
    };
    out.push({
      key: g.key, name: g.name, fromDepartment: g.fromDepartment,
      people: g.members.length,
      online: g.members.filter((m) => input.online.has(m.userId)).length,
      roots: roots.sort(sorter).map(node),
    });
  }

  // Departments in their set order, then by name; the groups made for people with no department last.
  const sortOf = (k: string) => departments.get(k.slice(5))?.sortOrder ?? 0;
  return out.sort((a, b) =>
    Number(a.fromDepartment === false) - Number(b.fromDepartment === false)
    || (a.fromDepartment && b.fromDepartment ? sortOf(a.key) - sortOf(b.key) : 0)
    || a.name.localeCompare(b.name));
}

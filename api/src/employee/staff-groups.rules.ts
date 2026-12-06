import { SELLING_POSITIONS } from '../common/positions';
import { canManageRecords } from '../common/mgmt-records-access';

/**
 * Whole groups of staff, to add in one go (owner, 2026-12-06: "when we add new meeting we need to be
 * able to choose all sales team or all management, like per department, so it will be easy to select
 * all sales team in one time").
 *
 * Built from what each active employee already carries - their department, team and position, and
 * their login's role - so a group is exactly the people the staff screens say belong to it:
 *
 *   Everyone        every active employee
 *   Management      who may manage the Management page's records: login role manager / admin /
 *                   super_admin, or position Agency Support Manager / Businessman (the same rule
 *                   as `canManageRecords`, so "management" means one thing)
 *   All sales team  the selling positions: sales, closer, online sale (SELLING_POSITIONS)
 *   each department, each team, each position
 *
 * A group with nobody in it is left out. Only the ids are returned, not who has which role: the
 * picker shows the group's name and how many people it adds.
 */

export interface GroupMember {
  id: string;
  position: string | null;
  department?: { id: string; name: string; isActive?: boolean | null } | null;
  team?: { id: string; name: string; isActive?: boolean | null } | null;
  user?: { role?: string | null } | null;
}

export type StaffGroupKind = 'everyone' | 'management' | 'sales' | 'department' | 'team' | 'position';

export interface StaffGroup { key: string; kind: StaffGroupKind; label: string; employeeIds: string[] }

export const POSITION_GROUP_LABEL: Record<string, string> = {
  sales: 'Sales',
  closer: 'Closers',
  online_sale: 'Online Sale',
  agency_support: 'Agency Support',
  agency_support_manager: 'Agency Support Managers',
  businessman: 'Businessmen',
};

export function buildStaffGroups(members: GroupMember[]): StaffGroup[] {
  const out: StaffGroup[] = [];
  const push = (key: string, kind: StaffGroupKind, label: string, ids: string[]) => {
    if (ids.length) out.push({ key, kind, label, employeeIds: ids });
  };

  push('everyone', 'everyone', 'Everyone', members.map((m) => m.id));
  push('management', 'management', 'Management', members
    .filter((m) => canManageRecords({ role: m.user?.role ?? null }, m.position))
    .map((m) => m.id));
  push('sales', 'sales', 'All sales team', members
    .filter((m) => !!m.position && (SELLING_POSITIONS as readonly string[]).includes(m.position))
    .map((m) => m.id));

  const grouped = (pick: (m: GroupMember) => { id: string; name: string; isActive?: boolean | null } | null | undefined) => {
    const map = new Map<string, { name: string; ids: string[] }>();
    for (const m of members) {
      const g = pick(m);
      if (!g || g.isActive === false) continue;
      const e = map.get(g.id) ?? { name: g.name, ids: [] };
      e.ids.push(m.id);
      map.set(g.id, e);
    }
    return [...map.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  };
  for (const [id, g] of grouped((m) => m.department)) push(`department:${id}`, 'department', `${g.name} department`, g.ids);
  for (const [id, g] of grouped((m) => m.team)) push(`team:${id}`, 'team', `${g.name} team`, g.ids);
  for (const [pos, label] of Object.entries(POSITION_GROUP_LABEL)) {
    push(`position:${pos}`, 'position', label, members.filter((m) => m.position === pos).map((m) => m.id));
  }
  return out;
}

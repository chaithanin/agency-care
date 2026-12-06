/**
 * "Add a whole group" of staff to a form's people list (owner, 2026-12-06). Pure, so the api tests
 * can load it; the picker is components/StaffGroupPicker.tsx, the groups api/src/employee/
 * staff-groups.rules.ts.
 */
export interface StaffGroup { key: string; kind: string; label: string; employeeIds: string[] }

/**
 * The chosen ids plus a group's people: the chosen ones first and in their order, nobody twice, and
 * only ids the form's own list knows - so the form never holds an id it cannot name.
 */
export function addGroup(chosen: string[], group: Pick<StaffGroup, 'employeeIds'>, known: Set<string>): string[] {
  const out = [...chosen];
  for (const id of group.employeeIds) if (known.has(id) && !out.includes(id)) out.push(id);
  return out;
}

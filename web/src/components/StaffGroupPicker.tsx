import { useEffect, useState } from 'react';
import { ListSubheader, MenuItem, TextField } from '@mui/material';
import { api } from '../api/client';
import { addGroup, type StaffGroup } from '../utils/staffGroups';

/**
 * "Add a whole group" - everyone, management, the sales team, a department, a team or a position -
 * in one pick (owner, 2026-12-06: "be able to choose all sales team or all management, like per
 * department, so it will be easy to select all sales team in one time").
 *
 * The groups come from `/employees/groups` (built in api/src/employee/staff-groups.rules.ts). Picking
 * one ADDS its people to whoever is already chosen; it never removes anybody, and the person can
 * still take anyone out of the list one by one. Only people the form's own list knows are added, so
 * the form never holds an id it cannot name. Shows nothing if the groups cannot be loaded.
 */
const SECTION: Record<string, string> = {
  everyone: 'Quick picks', management: 'Quick picks', sales: 'Quick picks',
  department: 'Departments', team: 'Teams', position: 'Positions',
};

export function useStaffGroups(enabled = true) {
  const [groups, setGroups] = useState<StaffGroup[]>([]);
  useEffect(() => {
    if (!enabled) return;
    api.get<StaffGroup[]>('/employees/groups').then((r) => setGroups(r.data ?? [])).catch(() => setGroups([]));
  }, [enabled]);
  return groups;
}

export default function StaffGroupPicker({ knownIds, chosenIds, onAdd, label = 'Add a whole group' }: {
  /** Ids the form's own people list holds. */
  knownIds: string[];
  chosenIds: string[];
  /** Called with the new full list of ids and the group's name. */
  onAdd: (ids: string[], groupLabel: string) => void;
  label?: string;
}) {
  const groups = useStaffGroups();
  const known = new Set(knownIds);
  const usable = groups
    .map((g) => ({ ...g, adds: g.employeeIds.filter((id) => known.has(id) && !chosenIds.includes(id)).length, size: g.employeeIds.filter((id) => known.has(id)).length }))
    .filter((g) => g.size > 0);
  if (!usable.length) return null;

  const items: JSX.Element[] = [];
  let section = '';
  for (const g of usable) {
    const s = SECTION[g.kind] ?? 'Other';
    if (s !== section) { section = s; items.push(<ListSubheader key={`h-${s}`}>{s}</ListSubheader>); }
    items.push(
      <MenuItem key={g.key} value={g.key} disabled={g.adds === 0}>
        {g.label} · {g.size} {g.size === 1 ? 'person' : 'people'}{g.adds === 0 ? ' (all added)' : g.adds < g.size ? ` (+${g.adds})` : ''}
      </MenuItem>,
    );
  }

  return (
    <TextField select size="small" label={label} value="" sx={{ minWidth: 260 }}
      onChange={(e) => {
        const g = usable.find((x) => x.key === e.target.value);
        if (g) onAdd(addGroup(chosenIds, g, known), g.label);
      }}
      helperText="Adds everybody in it; take anyone out afterwards">
      {items}
    </TextField>
  );
}

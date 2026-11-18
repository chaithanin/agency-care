/**
 * Is the New Booking form holding a unit the person cannot see? - pure, so it can be tested
 * (review of 2026-11-18, finding 7).
 *
 * The form keeps the chosen unit as an id. The picker only shows units of the project chosen
 * above it, from a list fetched for that project. Three ways the two came apart:
 *
 *   a draft restored    the draft kept the unit id, not the picker's project, so nothing showed
 *   a project changed   the id stayed from the previous project
 *   a unit taken        after a refused save the list is reloaded without it
 *
 * Since a booking takes a unit only if it is free (#351), a hidden unit that has been taken makes
 * every Save fail with nothing on screen to change. So the form says which room it is holding and
 * offers to clear it.
 */
export function hiddenUnitProblem(s: {
  unitId: string | null | undefined;
  unitProject: string;
  /** The list for `unitProject` has arrived. Before it has, nothing is concluded. */
  listLoaded: boolean;
  availableIds: string[];
  /** The room number the form also keeps, for saying which unit it is. */
  room?: string | null;
}): string {
  if (!s.unitId) return '';
  const which = s.room ? `Room ${s.room}` : 'A room';
  if (!s.unitProject) return `${which} is chosen for this booking but its project is not selected above. Choose the project to see it, or clear it.`;
  if (!s.listLoaded) return '';
  if (s.availableIds.includes(s.unitId)) return '';
  return `${which} is chosen for this booking but is no longer available in ${s.unitProject}. Choose another unit, or clear it.`;
}

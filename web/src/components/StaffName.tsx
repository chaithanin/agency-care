import { Stack } from '@mui/material';
import PersonChip from './PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';

/**
 * A staff member's name WITH their face, anywhere a name is shown (owner, 2026-11-18: "everywhere
 * an employee's name appears, put their photo in too").
 *
 * Give it the id the screen already has - `employeeId` for an Employee row (Task.assignedTo,
 * visit plans), `userId` for a login (createdBy, approvers, a deal's sale). The two are different
 * ids for the same person and the obvious field is often the other kind; pass the one the data
 * actually holds. With neither, the name alone is looked up, and finds a face only when exactly one
 * person has that name.
 *
 * No photo, or the directory not loaded yet, shows initials - never a broken image, never a wait.
 *
 *   <StaffName name={tk.assignedTo.name} employeeId={tk.assignedTo.id} />
 *   <StaffName name={r.createdBy?.name} userId={r.createdBy?.id} inline variant="caption" />
 */
export default function StaffName({
  employeeId, userId, ...chip
}: {
  employeeId?: string | null;
  userId?: string | null;
} & Parameters<typeof PersonChip>[0]) {
  const photos = useStaffPhotos();
  return <PersonChip {...chip} photoUrl={chip.photoUrl || staffPhotoFor(photos, { employeeId, userId, name: chip.name })} />;
}

/** One person of a record, with whichever id the record holds. */
export type StaffRef = { name: string; employeeId?: string | null; userId?: string | null };

/**
 * Several people of one record, each with their face - the seller and the colleagues who went along,
 * everyone an office visit was assigned to (2026-12-10: "show the seller photos everywhere"). One under
 * the other, so a narrow column never cuts a name in half. Nobody reads as a dash, like PersonChip.
 */
export function StaffNames({ people, size = 24, variant, dense }: {
  people: readonly StaffRef[];
  size?: number;
  variant?: Parameters<typeof PersonChip>[0]['variant'];
  /** Faces only, the names in their tooltips: for a tight cell. */
  dense?: boolean;
}) {
  if (!people.length) return <StaffName name={null} />;
  return (
    <Stack direction={dense ? 'row' : 'column'} spacing={dense ? 0.25 : 0.5} sx={{ minWidth: 0 }} flexWrap={dense ? 'wrap' : undefined} useFlexGap={dense}>
      {people.map((p, i) => (
        <StaffName key={`${p.employeeId ?? p.userId ?? p.name}-${i}`} name={p.name} employeeId={p.employeeId} userId={p.userId}
          size={size} variant={variant} dense={dense} />
      ))}
    </Stack>
  );
}

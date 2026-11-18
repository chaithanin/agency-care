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

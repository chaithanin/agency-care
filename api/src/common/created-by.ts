/**
 * Did this person create this record? - the one place that question is answered.
 *
 * Both sides must be present. An imported or system-made record has no creator, and a caller
 * whose token carries no id has none either; `null === null` would hand every ownerless record
 * to every such caller. That is not hypothetical: it is the shape of the hole found on deal
 * attachments, where a missing id matched a missing owner.
 */
export function createdBy(
  userId: string | null | undefined,
  record: { createdById?: string | null } | null | undefined,
): boolean {
  return !!userId && !!record?.createdById && record.createdById === userId;
}

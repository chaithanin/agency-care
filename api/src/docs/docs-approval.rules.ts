/**
 * Who may approve a document (SVA / SVR / MPA): administrators only. One list for DocsService and
 * for the Document items of the Approval Center, which let any signed-in account approve until
 * 2026-11-28. Checked against the more privileged of a person's two roles (effectiveRole).
 */
export const DOC_APPROVER_ROLES = ['admin', 'super_admin'] as const;

/** What "reject" means for a document in the Approval Center: it is cancelled, as it always was. */
export const DOC_REJECTED_STATUS = 'cancelled';

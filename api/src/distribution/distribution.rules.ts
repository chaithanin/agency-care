/**
 * Brochure Distribution rules (Baseline v1.0 · module 4) — pure functions.
 *
 * The one rule that must never be bypassed: a distribution cannot be saved without
 * at least one piece of evidence. Checked here and again in the service, so the QA
 * case ("save with no file -> rejected") runs without a database.
 */

export interface DistributionInput {
  agencyId?: string;
  itemId?: string;
  locationId?: string;
  qty?: number;
  fileCount: number;
}

export interface DistributionCheck {
  ok: boolean;
  error?: string;
}

export function checkDistribution(input: DistributionInput): DistributionCheck {
  if (!input.agencyId) return { ok: false, error: 'An agency is required' };
  if (!input.itemId) return { ok: false, error: 'An item is required' };
  if (!input.locationId) return { ok: false, error: 'A source location is required' };
  if (!Number.isInteger(input.qty) || (input.qty ?? 0) <= 0) return { ok: false, error: 'Quantity must be a whole number greater than zero' };
  // the evidence rule — at least one file, checked on the server, not just the form
  if (input.fileCount < 1) return { ok: false, error: 'At least one evidence file is required to record a distribution' };
  return { ok: true };
}

export const EVIDENCE_MIME_ALLOWED = [
  'image/jpeg', 'image/png', 'image/webp', 'image/heic',
  'application/pdf',
];

export function isAllowedEvidence(mime: string | undefined): boolean {
  if (!mime) return false;
  return EVIDENCE_MIME_ALLOWED.includes(mime);
}

/**
 * The Agency Matrix's letters and colours - P/C/L/V/U/B/E/O - for every screen that paints an activity
 * the way the Matrix does.
 *
 * It was a private table of AgencyMatrixPage. The Activity Calendar painted every plan one green of
 * its own, so the same plan was a blue P on the Matrix and a green block on the calendar (owner,
 * 2026-12-15: "the colours on the calendar should match the agency matrix"). Both pages read this now.
 *
 * The server's copy is ACTIVITY_META in api/src/agency-matrix/matrix-letters.rules.ts, which decides the
 * letter and colour of each plan the calendar sends; api/test/web/calendar-matrix-colours.spec.ts holds
 * the two tables together. The one difference is a word: the Matrix page calls C "Call / Text".
 *
 * This module imports nothing, so a test can load it.
 */

export type MatrixActType = 'plan' | 'call' | 'line' | 'visit' | 'visit_us' | 'bring_customer' | 'event' | 'other';

export const MATRIX_TYPES: MatrixActType[] = ['plan', 'call', 'line', 'visit', 'visit_us', 'bring_customer', 'event', 'other'];

export const MATRIX_META: Record<MatrixActType, { code: string; label: string; color: string }> = {
  plan:           { code: 'P', label: 'Plan',           color: '#4472C4' },
  call:           { code: 'C', label: 'Call / Text',    color: '#7030A0' }, // #call-text-redesign — display only; symbol stays 'C'
  line:           { code: 'L', label: 'LINE',           color: '#06C755' },
  visit:          { code: 'V', label: 'Visit Agency',   color: '#70AD47' },
  visit_us:       { code: 'U', label: 'Visit Us',       color: '#FFC000' },
  bring_customer: { code: 'B', label: 'Bring Customer', color: '#E91E63' },
  event:          { code: 'E', label: 'Event',          color: '#FF7043' },
  other:          { code: 'O', label: 'Other',          color: '#8892A0' },
};

/** The letter of a Matrix type, or '' for anything else. */
export function matrixCode(type?: string | null): string {
  return (MATRIX_META as Record<string, { code: string }>)[type ?? '']?.code ?? '';
}

/** The words of a Matrix type ("Visit Agency"), or '' for anything else. */
export function matrixLabel(type?: string | null): string {
  return (MATRIX_META as Record<string, { label: string }>)[type ?? '']?.label ?? '';
}

/** The types a visit plan can be painted as: L and E are Matrix ticks only, never a plan. */
export const PLAN_MATRIX_TYPES: MatrixActType[] = MATRIX_TYPES.filter((t) => t !== 'line' && t !== 'event');

/**
 * Text that can be read on a coloured block: white on the dark colours, near-black on the light ones.
 * The Matrix's U is a bright yellow, and white text on it cannot be read - every block used to be
 * white-on-colour because every colour on the calendar was dark.
 */
export function textOn(color?: string | null): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((color ?? '').trim());
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  // perceived brightness (ITU-R BT.601); above about 165 the block is light enough for dark text
  return (r * 299 + g * 587 + b * 114) / 1000 > 165 ? '#1F2937' : '#fff';
}

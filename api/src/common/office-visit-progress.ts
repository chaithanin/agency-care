import type { ReportState } from './activity-progress';
import { officeVisitWritten, type OfficeVisitWords } from './written-report';

/**
 * The report mark of an OFFICE visit, beside `progressOf` for plans (2026-12-08: "add seller report
 * text, needs to be showing").
 *
 * The form works the status out when the visit is saved: `completed` = the purpose, the discussion and
 * the result are written (old-customer.rules.ts `reportComplete`). Anything else still owes something:
 *
 *   written      completed, or some of it is written: `unfinished` then says a part is still empty
 *   missing      the visit was made and nobody wrote a word about it: the red mark
 *   waiting      it is booked for later
 *
 * A half-written report is not called missing: the words would stand beside a mark that denies them.
 */
export function officeVisitProgress(
  v: { status?: string | null; visitAt: Date | string } & OfficeVisitWords, now: Date = new Date(),
): { reportState: ReportState; unfinished: boolean } {
  if (v.status === 'completed') return { reportState: 'written', unfinished: false };
  if (officeVisitWritten(v)) return { reportState: 'written', unfinished: true };
  return { reportState: new Date(v.visitAt) > now ? 'waiting' : 'missing', unfinished: false };
}

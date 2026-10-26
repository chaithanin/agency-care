/**
 * The last report on a deal (owner, 2026-10-26): "add last report to the deal view".
 *
 * A seller opening a deal wants to know what was said the last time somebody saw this customer,
 * without leaving the card to go hunting for it.
 *
 * The subtle part is what counts as a REPORT. An office visit row is created the moment a customer
 * arrives, before anybody has written anything — so the most recent visit is often an arrival with
 * every field still blank. Showing that as "the last report" answers the question with silence and
 * looks like the report said nothing, which is worse than saying there isn't one. A visit counts
 * here only once it carries something somebody wrote.
 */

export interface ReportableVisit {
  id: string;
  visitNo?: string | null;
  visitAt: Date | string;
  bookingId?: string | null;
  leadId?: string | null;
  visitType?: string | null;
  purpose?: string | null;
  note?: string | null;
  result?: string | null;
  feedback?: string | null;
  problemHelp?: string | null;
  nextAction?: string | null;
  nextVisitDate?: Date | string | null;
  nextPlanStatus?: string | null;
  discussionTopics?: string[];
  photos?: unknown;
  createdById?: string | null;
  saleId?: string | null;
  saleIds?: string[];
  status?: string | null;
}

/** The fields a person fills in. Anything here means somebody reported; all blank means nobody did. */
export function hasReportContent(v: ReportableVisit): boolean {
  const text = [v.note, v.result, v.feedback, v.problemHelp, v.nextAction];
  if (text.some((t) => !!t && String(t).trim() !== '')) return true;
  return (v.discussionTopics ?? []).length > 0;
}

/**
 * The newest visit with something written on it.
 *
 * Visits linked straight to the deal win over visits merely linked to its customer, whatever their
 * dates: a report written against THIS deal is about this deal, while the customer may have been in
 * about something else entirely. Within each group, newest first.
 */
export function pickLastReport(
  visits: ReportableVisit[],
  dealId: string,
): { report: ReportableVisit | null; unreportedVisits: number } {
  const withContent = visits.filter(hasReportContent);
  const newest = (rows: ReportableVisit[]) =>
    [...rows].sort((a, b) => new Date(b.visitAt).getTime() - new Date(a.visitAt).getTime())[0] ?? null;

  const onDeal = newest(withContent.filter((v) => v.bookingId === dealId));
  return {
    report: onDeal ?? newest(withContent),
    // Said out loud rather than hidden: visits that happened and were never written up are the
    // reason a deal looks quiet, and the number is what makes somebody go and write one.
    unreportedVisits: visits.length - withContent.length,
  };
}

/** What the drawer prints, so a blank section is never mistaken for a blank report. */
export const LAST_REPORT_BASIS =
  'The most recent office visit that has something written on it, preferring one recorded against '
  + 'this deal over one recorded against the customer. Visits with nothing written are counted '
  + 'separately rather than shown as an empty report.';

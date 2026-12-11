/**
 * The follow-up a deal's card shows, and how late it is (owner, 2026-12-10, 51.jpg: "show the
 * follow-up status ... the delay in bigger bold text"). Pure: the dates are read in deals.service.ts.
 *
 * A follow-up is written in four places that do not keep each other in step: the deal's own "Next
 * follow-up", the customer's, the Next Plan of a visit report, and the seller follow-up that rings
 * (`seller_follow_ups`, which a visit's Next Plan mirrors). The card used the deal's own date only, so
 * a deal followed up from a visit report read "no follow-up". The card now shows the EARLIEST one still
 * open, wherever it was written, and says where - the earliest is the one somebody owes first.
 *
 * Open means: the deal's and the customer's date while set; a visit's Next Plan while it is neither
 * done nor cancelled, and only on the deal's LATEST visit (a later visit is the follow-through of the
 * plan before it, and plans written before Next Plan had a status would otherwise read late forever);
 * a seller follow-up until it is closed. A deal that is won or lost owes nobody a follow-up.
 */
import { deadlineState } from './hold-follow-up.rules';

export const FOLLOW_UP_SOURCES = ['deal', 'customer', 'visit', 'seller'] as const;
export type FollowUpSource = (typeof FOLLOW_UP_SOURCES)[number];

export const FOLLOW_UP_FROM: Record<FollowUpSource, string> = {
  deal: 'Deal follow-up',
  customer: 'Customer follow-up',
  visit: 'Next plan of the last visit',
  seller: 'Follow-up of a visit report',
};

export interface CardFollowUp {
  at: Date;
  source: FollowUpSource;
  from: string;
  /** Its time has passed. */
  overdue: boolean;
  /** Bangkok days past its day: 0 when it was due earlier today. Null when not late. */
  lateDays: number | null;
  /** Hours past its time, for one due earlier today. Null when not late. */
  lateHours: number | null;
}

/** Next Plan states after which the plan is no longer owed. */
const PLAN_ENDED = new Set(['done', 'cancelled']);
export const planOpen = (status: string | null | undefined) => !PLAN_ENDED.has(String(status ?? ''));

const bangkok = (x: Date) => x.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

/** The earliest open follow-up of the candidates, with its lateness; null when none or the deal is closed. */
export function cardFollowUp(
  candidates: { at: Date | null | undefined; source: FollowUpSource }[],
  now: Date,
  closed: boolean,
): CardFollowUp | null {
  if (closed) return null;
  const open = candidates.filter((c): c is { at: Date; source: FollowUpSource } => !!c.at && !Number.isNaN(c.at.getTime()));
  if (!open.length) return null;
  // earliest first; on the same instant, the order of FOLLOW_UP_SOURCES (the deal's own first)
  open.sort((a, b) => a.at.getTime() - b.at.getTime() || FOLLOW_UP_SOURCES.indexOf(a.source) - FOLLOW_UP_SOURCES.indexOf(b.source));
  const first = open[0];
  const overdue = first.at.getTime() < now.getTime();
  const days = overdue ? -(deadlineState(bangkok(first.at), bangkok(now)).days ?? 0) || 0 : null;
  return {
    at: first.at,
    source: first.source,
    from: FOLLOW_UP_FROM[first.source],
    overdue,
    lateDays: days,
    lateHours: overdue ? Math.floor((now.getTime() - first.at.getTime()) / 3_600_000) : null,
  };
}

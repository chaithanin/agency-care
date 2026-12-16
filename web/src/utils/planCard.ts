/**
 * A plan's card on the Activity Calendar (owner, 2026-12-15: "the plan card should show the agency
 * history, notes, files, logo, last topic, planned topic, and who made the plan and when").
 *
 * The shape is the server's `PlanCard` (api/src/appointment/plan-card.ts). The Overview gets it on
 * every plan it lists (`planCard`); the Calendar tab reads it from GET /appointments/plan-cards when a
 * day or a plan is opened, so the month's payload stays as light as it was. The agency's history and
 * the plan's files are not in it: they load from their own routes when somebody opens them.
 *
 * This module imports nothing, so a test can load it.
 */

export interface PlanCard {
  /** Who made the plan. Null for one the system made, or one older than the column. */
  createdBy: { id: string; name: string } | null;
  createdAt: string | null;
  agencyLogo: string | null;
  /** The agency's internal note - only sent for an agency the viewer may open. */
  agencyNote: string | null;
  /** May the viewer open the agency (its profile and history)? */
  agencyInSight: boolean;
  plannedTopic: string | null;
  lastTopic: { planId: string; date: string; by: string | null; text: string | null } | null;
}

/** The most ids one request asks for - PLAN_CARDS_MAX on the server. */
export const PLAN_CARDS_PER_REQUEST = 200;

/** The ids to ask for, once each, at most one request's worth. Empty ids are dropped. */
export function planCardIds(ids: readonly (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((x): x is string => !!x))].sort().slice(0, PLAN_CARDS_PER_REQUEST);
}

/**
 * The last-topic line: "12 Dec 2026 · Anna: Asked for the new price list", "... - nothing written",
 * or that this is the first activity at the agency. `day` formats a YYYY-MM-DD for the screen.
 */
export function lastTopicText(card: PlanCard | null | undefined, day: (ymd: string) => string = (d) => d): string {
  const last = card?.lastTopic;
  if (!last) return 'No earlier activity at this agency';
  const head = [day(last.date), last.by].filter(Boolean).join(' · ');
  return last.text ? `${head}: ${last.text}` : `${head} - nothing written`;
}

/**
 * Deals still sitting with a seller who has left (owner, 2026-10-20).
 *
 * The Team page lists people who are still here. A deal whose seller has since been made inactive
 * therefore lands in no row at all: it is not in anybody's figures, nobody is reminded about it,
 * and it does not appear in the "Overdue Deal" tile however late it gets. On the day this was
 * written that was Kat and Joy between them, holding deals worth several million baht — work that
 * was invisible rather than finished.
 *
 * Two decisions are deliberate and are the reason this file exists rather than a loop in a service:
 *
 *   · OPEN DEALS ONLY. A deal that reached Completed or Cancelled is history, and history records
 *     who actually did the work. Moving it would move somebody else's sale into a new column and
 *     change figures people have already been paid and judged on.
 *
 *   · THE LIST IS BOUNDED. Reassigning is restricted to the deals this page itself reports, so the
 *     endpoint can never be used to move an arbitrary deal away from somebody who is still here —
 *     that remains the deal dialog's job, where the usual access rule applies.
 */

/** Who may move a deal off somebody who has left. Same list as the other attribution tools. */
export const DEPARTED_DEAL_ROLES = ['admin', 'super_admin', 'manager'];

export interface StageRow { key: string; isWon: boolean; isLost: boolean }

export interface EmployeeRow {
  id: string;
  userId: string | null;
  name: string;
  isActive: boolean;
}

export interface DealRow {
  id: string;
  saleId: string | null;
  bookingNo: string | null;
  dealName: string | null;
  customerName: string | null;
  status: string;
  value: number;
  nextFollowUpAt: Date | string | null;
  updatedAt: Date | string | null;
}

export interface FormerSeller {
  employeeId: string;
  userId: string;
  name: string;
  deals: number;
  value: number;
  overdue: number;
}

/**
 * A deal is open while its stage is neither won nor lost — read from the stage table, never from a
 * list written here, because stages are configurable and a hard-coded list drifts the first time
 * one is renamed.
 */
export function openStageKeys(stages: StageRow[]): string[] {
  return stages.filter((s) => !s.isWon && !s.isLost).map((s) => s.key);
}

/** People who have left and still hold work: inactive, and with an account a deal can point at. */
export function departedUserIds(employees: EmployeeRow[]): string[] {
  return employees.filter((e) => !e.isActive && e.userId).map((e) => e.userId as string);
}

/**
 * One row per person who has left, heaviest first — by money, because that is the order in which
 * leaving a deal where it is costs something.
 */
export function groupByFormerSeller(
  deals: DealRow[],
  employees: EmployeeRow[],
  today: Date,
): FormerSeller[] {
  const byUser = new Map<string, EmployeeRow>();
  for (const e of employees) if (e.userId) byUser.set(e.userId, e);

  const rows = new Map<string, FormerSeller>();
  for (const d of deals) {
    const e = d.saleId ? byUser.get(d.saleId) : undefined;
    // Somebody still here never appears, whatever the caller passed in: a row for an active
    // seller on this page would read as "they have left", which is a worse error than a gap.
    if (!e || !e.userId || e.isActive) continue;
    let r = rows.get(e.userId);
    if (!r) {
      r = { employeeId: e.id, userId: e.userId, name: e.name, deals: 0, value: 0, overdue: 0 };
      rows.set(e.userId, r);
    }
    r.deals++;
    r.value += Number(d.value) || 0;
    if (d.nextFollowUpAt && new Date(d.nextFollowUpAt) < today) r.overdue++;
  }
  return [...rows.values()].sort((a, b) => b.value - a.value || b.deals - a.deals);
}

/**
 * Why a deal would not be a card on the Kanban board even after somebody takes it on.
 *
 * The board is not the whole table. It hides rows marked as imported history, rows older than the
 * configured start date, and rows whose stage has been switched off — the last of these appear in
 * the board's "orphans" warning rather than as a card. Five of the deals on this page on the day it
 * was written were in that position, worth about 20 million baht between them, which is far too
 * much money to hand over while quietly implying it will show up on the board tomorrow.
 *
 * The flag itself is decided by running the BOARD'S OWN filter over these ids (see the service), so
 * the two cannot drift apart. This function only puts the reason into words.
 */
export type BoardHiddenReason = 'legacy' | 'stage-off' | 'before-start-date';

export const BOARD_HIDDEN_LABEL: Record<BoardHiddenReason, string> = {
  legacy: 'Imported history — the board hides these',
  'stage-off': 'Its stage is switched off — the board shows it as an orphan, not a card',
  'before-start-date': 'Older than the board’s start date',
};

export function hiddenReason(
  deal: { dataScope?: string | null; status: string },
  activeStageKeys: Set<string>,
): BoardHiddenReason {
  if (deal.dataScope === 'legacy') return 'legacy';
  if (!activeStageKeys.has(deal.status)) return 'stage-off';
  return 'before-start-date';
}

/**
 * Two of the three reasons are about THIS deal, and the button settles both by recording that a
 * person put it back into play (`activatedAt`, the same stamp activating a legacy customer uses):
 *
 *   legacy            the row is marked imported history
 *   before-start-date it is older than the board's start date. The floor is a default about a
 *                     whole era of imported history, not a judgement about one deal, so one deal
 *                     can be lifted out of it without moving the date for every other old deal
 *
 * The third is not about the deal at all:
 *
 *   stage-off         its stage has been switched off; the fix is to re-enable the stage or move
 *                     the deal to one that is on, neither of which belongs on a bulk button
 *
 * This was found the hard way. The button first shipped fixing `legacy` only, and four of the five
 * deals it was used on were ALSO older than the floor — so they were "shown on the board" and
 * stayed invisible, which is the one thing a button like this must never do.
 */
export const SHOWABLE_REASONS: BoardHiddenReason[] = ['legacy', 'before-start-date'];

/** Kept for readers of the older wording: the reason the button was first written for. */
export const SHOWABLE_REASON: BoardHiddenReason = 'legacy';

export function canShowOnBoard(why: BoardHiddenReason): boolean {
  return SHOWABLE_REASONS.includes(why);
}

export const NOT_SHOWABLE_ADVICE: Record<'stage-off', string> = {
  'stage-off': 'Re-enable that stage, or move the deal to a stage that is switched on',
};

export function planShowOnBoard(
  req: { dealIds: unknown },
  showable: Set<string>,
): { ok: true; dealIds: string[] } | { ok: false; error: string } {
  const raw = Array.isArray(req.dealIds) ? req.dealIds : [];
  const dealIds = [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))];
  if (!dealIds.length) return { ok: false, error: 'Choose at least one deal' };
  const strays = dealIds.filter((id) => !showable.has(id));
  if (strays.length) {
    return {
      ok: false,
      error: strays.length === dealIds.length
        ? 'None of those deals are hidden for a reason this button can fix — reload the page and read the reason beside each one'
        : `${strays.length} of those deals are hidden for a reason this button cannot fix — reload the page and read the reason beside each one`,
    };
  }
  return { ok: true, dealIds };
}

export interface ReassignRequest {
  dealIds: unknown;
  toUserId: unknown;
}

export interface ReassignPlan {
  dealIds: string[];
  toUserId: string;
}

/**
 * What a reassignment is allowed to be. Every failure here is a sentence a person can act on —
 * "the deal list moved on" is what somebody sees when two people work the page at once, and it is
 * not the same problem as picking a person who has themselves left.
 */
export function planReassign(
  req: ReassignRequest,
  movable: Set<string>,
  activeUserIds: Set<string>,
): { ok: true; plan: ReassignPlan } | { ok: false; error: string } {
  const toUserId = typeof req.toUserId === 'string' ? req.toUserId.trim() : '';
  if (!toUserId) return { ok: false, error: 'Choose the person who takes these deals over' };
  if (!activeUserIds.has(toUserId)) {
    return { ok: false, error: 'That person is not on the active staff list — pick somebody who is still here' };
  }

  const raw = Array.isArray(req.dealIds) ? req.dealIds : [];
  const dealIds = [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))];
  if (!dealIds.length) return { ok: false, error: 'Choose at least one deal to move' };

  const strays = dealIds.filter((id) => !movable.has(id));
  if (strays.length) {
    return {
      ok: false,
      error: strays.length === dealIds.length
        ? 'None of those deals belong to somebody who has left any more — reload the page'
        : `${strays.length} of those deals are no longer on this list — reload the page and try again`,
    };
  }

  return { ok: true, plan: { dealIds, toUserId } };
}

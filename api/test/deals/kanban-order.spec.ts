import 'reflect-metadata';
import { KANBAN_STAGES, KANBAN_STAGE_ORDER, kanbanSortOrder } from '../../src/common/kanban-stages';

/**
 * The board order. The seed derives deal_stages.sort_order from KANBAN_STAGE_ORDER, so asserting this
 * list asserts the board.
 *
 * Updated 2026-09-28: Holding and Reservation became ONE column, `holding_reservation`, in Phase 1 of
 * the Sales CRM restructure (live since 19 Sep). Each deal still says which of the two it is, but that
 * lives in its sub status, not in a stage of its own — see common/report-status-stage.ts.
 */
describe('kanban stage order — final Lead Status sequence', () => {
  it('board order is exactly Open → 1st → 2nd → 3rd → 4th → Holding / Reservation → Missed → Closed → Cancelled', () => {
    expect(KANBAN_STAGE_ORDER).toEqual([
      'open',
      'first_follow_up',
      'second_follow_up',
      'third_follow_up',
      'fourth_follow_up',
      'holding_reservation',
      'missed',
      'completed',
      'cancelled',
    ]);
  });

  it('sort_order is derived from board position (10, 20, …) and strictly increasing', () => {
    const orders = KANBAN_STAGE_ORDER.map((k) => kanbanSortOrder(k));
    expect(orders).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90]);
    for (let i = 1; i < orders.length; i++) expect(orders[i]).toBeGreaterThan(orders[i - 1]);
  });

  it('Holding / Reservation sits after the 4th follow-up and before Missed', () => {
    const i = (k: string) => KANBAN_STAGE_ORDER.indexOf(k);
    expect(i('fourth_follow_up')).toBeLessThan(i('holding_reservation'));
    expect(i('holding_reservation')).toBeLessThan(i('missed'));
  });

  it('the old separate stages are gone from the board', () => {
    expect(KANBAN_STAGE_ORDER).not.toContain('holding');
    expect(KANBAN_STAGE_ORDER).not.toContain('reserve');
  });

  it('won/lost flags unchanged: completed = won, cancelled = lost, others neither', () => {
    const byKey = Object.fromEntries(KANBAN_STAGES.map((s) => [s.key, s]));
    expect(byKey.completed.isWon).toBe(true);
    expect(byKey.completed.isLost).toBe(false);
    expect(byKey.cancelled.isLost).toBe(true);
    expect(byKey.cancelled.isWon).toBe(false);
    expect(byKey.fourth_follow_up.isWon).toBe(false);
    expect(byKey.fourth_follow_up.isLost).toBe(false);
    expect(byKey.holding_reservation.isWon).toBe(false);
    expect(byKey.holding_reservation.isLost).toBe(false);
  });

  it('stage identities/labels are unchanged where they still exist', () => {
    const byKey = Object.fromEntries(KANBAN_STAGES.map((s) => [s.key, s]));
    expect(byKey.fourth_follow_up.label).toBe('4th Follow Up');
    expect(byKey.completed.label).toBe('Closed Deals');
    expect(byKey.holding_reservation.label).toBe('Holding / Reservation');
    expect(new Set(KANBAN_STAGE_ORDER).size).toBe(KANBAN_STAGE_ORDER.length); // no duplicate keys
  });
});

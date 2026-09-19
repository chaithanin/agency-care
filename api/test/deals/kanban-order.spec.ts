import 'reflect-metadata';
import { KANBAN_STAGES, KANBAN_STAGE_ORDER, kanbanSortOrder } from '../../src/common/kanban-stages';

/**
 * Commit B — final Kanban / Lead Status ordering.
 * The seed derives deal_stages.sort_order from KANBAN_STAGE_ORDER, so asserting this list asserts
 * the board order. Stage identities, labels, and won/lost flags must be unchanged from Commit A.
 */
describe('kanban stage order — final Lead Status sequence', () => {
  it('board order is exactly Open → 1st → 2nd → 3rd → Holding → 4th → Reservation → Missed → Closed → Cancelled', () => {
    expect(KANBAN_STAGE_ORDER).toEqual([
      'open',
      'first_follow_up',
      'second_follow_up',
      'third_follow_up',
      'holding',
      'fourth_follow_up',
      'reserve',
      'missed',
      'completed',
      'cancelled',
    ]);
  });

  it('sort_order is derived from board position (10, 20, …) and strictly increasing', () => {
    const orders = KANBAN_STAGE_ORDER.map((k) => kanbanSortOrder(k));
    expect(orders).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    for (let i = 1; i < orders.length; i++) expect(orders[i]).toBeGreaterThan(orders[i - 1]);
  });

  it('4th Follow Up sits after Holding and before Reservation', () => {
    const i = (k: string) => KANBAN_STAGE_ORDER.indexOf(k);
    expect(i('holding')).toBeLessThan(i('fourth_follow_up'));
    expect(i('fourth_follow_up')).toBeLessThan(i('reserve'));
  });

  it('won/lost flags unchanged: completed = won, cancelled = lost, others neither', () => {
    const byKey = Object.fromEntries(KANBAN_STAGES.map((s) => [s.key, s]));
    expect(byKey.completed.isWon).toBe(true);
    expect(byKey.completed.isLost).toBe(false);
    expect(byKey.cancelled.isLost).toBe(true);
    expect(byKey.cancelled.isWon).toBe(false);
    expect(byKey.fourth_follow_up.isWon).toBe(false);
    expect(byKey.fourth_follow_up.isLost).toBe(false);
  });

  it('stage identities/labels are unchanged (fourth_follow_up = "4th Follow Up")', () => {
    const byKey = Object.fromEntries(KANBAN_STAGES.map((s) => [s.key, s]));
    expect(byKey.fourth_follow_up.label).toBe('4th Follow Up');
    expect(byKey.completed.label).toBe('Closed Deals');
    expect(byKey.reserve.label).toBe('Reservation');
    expect(new Set(KANBAN_STAGE_ORDER).size).toBe(KANBAN_STAGE_ORDER.length); // no duplicate keys
  });
});

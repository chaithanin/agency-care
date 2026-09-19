/**
 * Single source of truth for the ACTIVE Kanban / Lead Status stages, in board order (left → right).
 * Seeded by PrismaService (the former inline KANBAN17 list); `sort_order` is derived from array
 * position, so the sequence here is authoritative for both the Kanban board and the report order.
 * Keys map 1:1 to Booking.status and DealStage.key — identities, labels, colors, and won/lost flags
 * are unchanged from the previously seeded stages; only the ordering is finalised here.
 */
export interface KanbanStageSeed {
  key: string;
  label: string;
  color: string;
  isWon: boolean;
  isLost: boolean;
}

export const KANBAN_STAGES: KanbanStageSeed[] = [
  { key: 'open', label: 'Open', color: '#64748B', isWon: false, isLost: false },
  { key: 'first_follow_up', label: '1st Follow Up', color: '#EC407A', isWon: false, isLost: false },
  { key: 'second_follow_up', label: '2nd Follow Up', color: '#AB47BC', isWon: false, isLost: false },
  { key: 'third_follow_up', label: '3rd Follow Up', color: '#7E57C2', isWon: false, isLost: false },
  { key: 'fourth_follow_up', label: '4th Follow Up', color: '#5C6BC0', isWon: false, isLost: false },
  // Phase 1: Holding and Reservation are one funnel stage; which one it is lives in Booking.subStatus.
  // Keeps Reservation's colour and its slot after 4th Follow Up, per the Migration sheet.
  { key: 'holding_reservation', label: 'Holding / Reservation', color: '#FFA726', isWon: false, isLost: false },
  { key: 'missed', label: 'Missed', color: '#8D6E63', isWon: false, isLost: false },
  { key: 'completed', label: 'Closed Deals', color: '#2E7D32', isWon: true, isLost: false },
  { key: 'cancelled', label: 'Cancelled', color: '#B0593E', isWon: false, isLost: true },
];

/** Active Kanban stage keys in board order. */
export const KANBAN_STAGE_ORDER: string[] = KANBAN_STAGES.map((s) => s.key);

/** sort_order value for a stage key (10, 20, …), derived from board position. */
export function kanbanSortOrder(key: string): number {
  return (KANBAN_STAGE_ORDER.indexOf(key) + 1) * 10;
}

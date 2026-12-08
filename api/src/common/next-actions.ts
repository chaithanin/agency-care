/**
 * The next step a seller chooses at the end of a report. One list, so the report form, the follow-up it
 * makes and its task use the same words. Keys are stored in `VisitPlan.nextActionType`.
 * The web has the same list in web/src/utils/nextActions.ts; test/seller-follow-up holds them together.
 */
export const NEXT_ACTION_LABELS = {
  call_again: 'Call Again',
  visit_again: 'Visit Again',
  send_promotion: 'Send Promotion',
  send_price: 'Send Price',
  prepare_contract: 'Prepare Contract',
  bring_customer: 'Bring Customer',
  training: 'Training',
  other: 'Other',
} as const;

export type NextAction = keyof typeof NEXT_ACTION_LABELS;
export const NEXT_ACTIONS = Object.keys(NEXT_ACTION_LABELS) as NextAction[];

export function isNextAction(v: unknown): v is NextAction {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(NEXT_ACTION_LABELS, v);
}

/** An office visit report has no list of next steps, only a date: its follow-up is simply a follow-up. */
export const GENERAL_FOLLOW_UP = 'follow_up';

export const nextActionLabel = (v?: string | null) =>
  (isNextAction(v) ? NEXT_ACTION_LABELS[v] : v === GENERAL_FOLLOW_UP ? 'Follow Up' : String(v ?? '').replace(/_/g, ' '));

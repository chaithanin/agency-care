/**
 * The next step chosen at the end of a report. Same keys and words as api/src/common/next-actions.ts;
 * api/test/seller-follow-up/rules.spec.ts compares the two files.
 */
export const NEXT_ACTION_LABELS: Record<string, string> = {
  call_again: 'Call Again',
  visit_again: 'Visit Again',
  send_promotion: 'Send Promotion',
  send_price: 'Send Price',
  prepare_contract: 'Prepare Contract',
  bring_customer: 'Bring Customer',
  training: 'Training',
  other: 'Other',
};

export const NEXT_ACTIONS = Object.entries(NEXT_ACTION_LABELS).map(([key, label]) => ({ key, label }));

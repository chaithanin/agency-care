/**
 * Task types — the one list every task and workflow picker offers (owner, 2026-11-26: "add task
 * names as: visit us, invitation for party or event, change visit to be visit agency office, add go
 * with agency for coffee or food").
 *
 * There were three copies of this list (Tasks, Workflows, the Create Task / Workflow dialog), two of
 * them shorter than the third, and every one printed the raw key ("followup_hold"). One list, with
 * labels, so a new type appears everywhere at once.
 *
 * The KEY is what is stored on the task and what the reports count: `visit` stays `visit`, only
 * its label changes, so every visit count already in the KPI and activity reports keeps counting it.
 */
export const TASK_TYPES: { key: string; label: string }[] = [
  { key: 'call', label: 'Call' },
  { key: 'visit', label: 'Visit agency office' },
  { key: 'visit_us', label: 'Visit us (agency comes to our office)' },
  { key: 'event_invite', label: 'Invitation for party or event' },
  { key: 'coffee_meal', label: 'Coffee / meal with agency' },
  { key: 'orientation', label: 'Orientation' },
  { key: 'customer', label: 'Customer' },
  { key: 'followup', label: 'Follow-up' },
  { key: 'followup_hold', label: 'Follow-up (holding)' },
  { key: 'delivery', label: 'Delivery' },
  { key: 'event', label: 'Event' },
  { key: 'meeting', label: 'Meeting' },
  { key: 'training', label: 'Training' },
  { key: 'internal', label: 'Internal' },
  { key: 'other', label: 'Other' },
];

const LABEL = new Map(TASK_TYPES.map((t) => [t.key, t.label]));

/** The label for a stored key; an unknown key (an old or imported one) shows as it was stored. */
export const taskTypeLabel = (key: string | null | undefined): string => (key ? LABEL.get(key) ?? key : '—');

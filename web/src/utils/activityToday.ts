/**
 * "Total Salespeople Activity Today" on the page: the four numbers and the records behind each, from
 * one answer of the server (api/src/dashboard/activity-today.rules.ts). Calls and texts are apart:
 * the old "Call / Text" line counted the phone log, which holds no text.
 */
export type ActivityKind = 'visit' | 'call' | 'text' | 'office';

export interface ActivityNumbers { visitAgency: number; calls?: number; texts?: number; callText: number; officeVisit: number; total: number }

export const ACTIVITY_LINES: readonly { kind: ActivityKind; label: string; hint: string; of: (n: ActivityNumbers) => number }[] = [
  { kind: 'visit', label: 'Visit Agency', hint: 'Check-ins at an agency', of: (n) => n.visitAgency },
  // an answer from before the split has the two together, and they were all phone calls
  { kind: 'call', label: 'Calls', hint: 'Phone calls in the call log', of: (n) => n.calls ?? n.callText },
  { kind: 'text', label: 'Texts', hint: 'Messages recorded on an activity', of: (n) => n.texts ?? 0 },
  { kind: 'office', label: 'Office Visit', hint: 'Visitors to our office', of: (n) => n.officeVisit },
];

/** The numbers of a list that was just read, so the tile behind the dialog says what the list holds. */
export function countActivities(rows: readonly { kind: ActivityKind }[]): ActivityNumbers {
  const n = (k: ActivityKind) => rows.filter((r) => r.kind === k).length;
  return { visitAgency: n('visit'), calls: n('call'), texts: n('text'), callText: n('call') + n('text'), officeVisit: n('office'), total: rows.length };
}

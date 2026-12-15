import { formatDate, formatDateTime } from './format';
import { shiftYmd } from './today';

/**
 * What is known about one lead, as the server sends it (api/src/common/lead-brief.ts), and the words a
 * list prints for it. Nothing is guessed: what no record says reads "Not recorded".
 * No React here, so the words can be tested without a page.
 */
export interface LeadBrief {
  nationality: string | null;
  purpose: string | null;
  /** `rule`: the online-lead rule that gave the seller (2026-12-10); `by` is then the manager who applied it, or nobody (on arrival). */
  assigned: { how: 'nobody' | 'automatic' | 'by_person' | 'registration' | 'not_recorded'; by: string | null; at: string | null; rule?: string };
  /** The reader may not open this customer: contact, talks, next step and deal are kept back, not empty. */
  restricted: boolean;
  /** `firstBy` / `lastBy`: the person on the record of that moment (2026-12-12); absent or null when only a stamp says it. */
  contact: { contacted: boolean; firstAt: string | null; lastAt: string | null; firstBy?: string | null; lastBy?: string | null } | null;
  /** Newest first; `discussedTotal` is how many there are. */
  discussed: { at: string; how: string; by: string | null; text: string }[];
  discussedTotal: number;
  next: {
    kind: 'task' | 'appointment' | 'visit' | 'deal_follow_up' | 'follow_up'; id: string | null; date: string; time: string | null;
    what: string; who: string | null; overdue: boolean; others: number;
  } | null;
  deal: { id: string; bookingNo: string; stage: string; others: number } | null;
  /** The appointments of yesterday and today, whatever became of them, oldest first (2026-12-15); absent from an older server. */
  appointments?: { id: string; date: string; time: string | null; status: string; what: string; who: string | null }[];
}

export const NOT_RECORDED = 'Not recorded';
export const KEPT_BACK = 'Only for the team of this customer';

export function assignedText(a: LeadBrief['assigned']): string {
  switch (a.how) {
    case 'nobody': return 'Not assigned to a seller yet';
    // the online-lead rules: on arrival nobody pressed anything; a proposal was applied by a manager
    case 'automatic': return a.rule ? `Automatic, ${a.by ? `applied by ${a.by}` : 'by the online rules'}` : `Automatic${a.by ? `, from ${a.by}` : ''}`;
    case 'by_person': return `Manual, by ${a.by ?? 'a person whose name is not recorded'}`;
    case 'registration': return `Manual, chosen by ${a.by ?? 'the person'} who registered the customer`;
    default: return 'Automatic or manual: not recorded';
  }
}

/** "First 2 Dec 2026, 10:05 · Osman" and "Last 7 Dec 2026, 16:40"; one line when there was one contact. */
export function contactLines(c: LeadBrief['contact']): string[] {
  if (!c?.contacted) return [];
  const by = (who?: string | null) => (who ? ` · ${who}` : '');
  if (!c.firstAt || c.firstAt === c.lastAt) return [`${formatDateTime(c.lastAt)}${by(c.lastBy ?? c.firstBy)}`];
  return [`First ${formatDateTime(c.firstAt)}${by(c.firstBy)}`, `Last ${formatDateTime(c.lastAt)}${by(c.lastBy)}`];
}

/**
 * The small mark beside the seller in the Lead Registration list (Nina, 2026-12-12: "auto or manual
 * assignment"): Auto, Manual or Registered, and the whole sentence for its tooltip. Nothing when there
 * is no seller or nothing says how they were given.
 *
 * A Manual or Registered mark names the person who entered it (owner, 2026-12-15, #36): "Manual ·
 * Nina". The name is the one on the customer's History (the audit log entry of the assignment, or
 * of the registration), read for the whole page at once (api common/lead-brief.ts readAssigned). An
 * entry whose person is no longer known reads "Manual" alone, and a lead with no entry gets no mark:
 * never a guess.
 */
export function assignedChip(a: Pick<LeadBrief['assigned'], 'how' | 'by' | 'at' | 'rule'> | null | undefined): { label: string; hint: string } | null {
  if (!a) return null;
  const when = a.at ? ` · ${formatDateTime(a.at)}` : '';
  const hint = `${assignedText({ how: a.how, by: a.by, at: a.at, rule: a.rule })}${a.rule ? ` (${a.rule})` : ''}${when}`;
  switch (a.how) {
    case 'automatic': return { label: 'Auto', hint };
    case 'by_person': return { label: a.by ? `Manual · ${a.by}` : 'Manual', hint };
    case 'registration': return { label: a.by ? `Registered · ${a.by}` : 'Registered', hint };
    default: return null;
  }
}

/** The talks as one text, newest first, each with its day, kind and writer. */
export function talksText(b: Pick<LeadBrief, 'discussed' | 'discussedTotal'>): string {
  const more = b.discussedTotal - b.discussed.length;
  return [
    ...b.discussed.map((t) => `${[formatDate(t.at), t.how, t.by].filter(Boolean).join(' · ')}\n${t.text}`),
    ...(more > 0 ? [`+ ${more} more on the customer page`] : []),
  ].join('\n');
}

/**
 * "Yesterday 14:00 · Appointment: Online · Confirmed · Kim" - an appointment of yesterday or today
 * (owner, 2026-12-15: "today's and yesterday's appointments"). `today` is yyyy-mm-dd.
 */
export function appointmentLine(a: NonNullable<LeadBrief['appointments']>[number], today: string, status: (s: string) => string): string {
  const day = a.date === today ? 'Today' : a.date === shiftYmd(today, -1) ? 'Yesterday' : formatDate(a.date);
  return [`${day}${a.time ? ` ${a.time}` : ''}`, a.what, status(a.status), a.who].filter(Boolean).join(' · ');
}

/** The Activity Calendar on the day of the step: tasks, appointments, visits and follow-ups are all on it. */
export const calendarDay = (day: string) => `/appointments?view=calendar&date=${day}`;

/** Everything a person can read about the lead, for the search box above the list. */
export function leadBriefText(b?: LeadBrief | null): (string | null)[] {
  if (!b) return [];
  const { next: n, deal: d } = b;
  return [
    b.nationality ?? NOT_RECORDED, b.purpose, assignedText(b.assigned),
    ...(b.restricted ? [KEPT_BACK] : [
      b.contact?.contacted ? 'Contacted' : 'Not contacted yet', ...contactLines(b.contact), talksText(b),
      n && [formatDate(n.date), n.time, n.what, n.who, n.overdue && 'overdue'].filter(Boolean).join(' '),
      d && `${d.stage} ${d.bookingNo}`,
      ...(b.appointments ?? []).map((a) => [a.what, a.status, a.who].filter(Boolean).join(' ')),
    ]),
  ];
}

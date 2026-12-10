import { STATUS_LABEL } from '../agency-onboarding/onboarding-catalogue';

/**
 * The 09:00 onboarding reminder — pure rules.
 *
 * ── Why this exists at all ──────────────────────────────────────────────────
 *
 * The reminder used to read `agency_onboardings`, the old checklist table, which nothing has
 * written to since the 7-phase module took over. It found zero rows and sent nothing, silently,
 * and the only visible symptom was an absence - which is why it stood for weeks.
 *
 * The figures now come from the Onboarding page's own `list()`. These functions decide WHO gets a
 * message and WHAT it says, and they take plain rows so the decision can be tested without a
 * database, a clock or a cron.
 *
 * ── The two judgements ──────────────────────────────────────────────────────
 *
 * 1. Completed onboardings are not reminded about. Everything else is, including `new`: an
 *    onboarding that has never moved is exactly the one worth a nudge.
 * 2. Only the primary responsible seller is told. Participants (FR13) see the onboarding on their
 *    own dashboard, but one checklist nagging four people every morning is how a team learns to
 *    ignore the bell - and once they do, the reminders that matter are lost with it.
 */

export interface BoardItem {
  /** The onboarding's agency: the message opens that onboarding. */
  agencyId?: string;
  agencyName: string;
  employeeId?: string | null;
  status: string;
  phase: number;
  done: number;
  total: number;
  nextAction: string;
}

export interface ReminderMessage {
  userId: string;
  agencyId?: string;
  title: string;
  body: string;
}

/** Everything still in progress, in the order the board gave them. */
export function remindable(items: BoardItem[]): BoardItem[] {
  return items.filter((i) => i.status !== 'completed');
}

/**
 * Open onboardings with nobody responsible. They cannot be reminded about - there is no one to
 * tell - so the number is logged rather than quietly dropped: an onboarding nobody owns is a
 * management problem, and an invisible one stays unsolved.
 */
export function unassigned(items: BoardItem[]): number {
  return remindable(items).filter((i) => !i.employeeId).length;
}

/**
 * The messages to send, one per open onboarding whose seller has a login.
 *
 * `userOf` maps employee id to user id; an employee with no user account yields nothing, which is
 * correct - there is no bell to ring.
 */
export function reminders(items: BoardItem[], userOf: Map<string, string | null>): ReminderMessage[] {
  const out: ReminderMessage[] = [];
  for (const i of remindable(items)) {
    const userId = i.employeeId ? userOf.get(i.employeeId) : null;
    if (!userId) continue;
    out.push({
      userId,
      agencyId: i.agencyId,
      title: `📋 Onboarding: ${i.agencyName} (${i.done}/${i.total})`,
      // Phase, status and the next step, worded as the page words them. "Complete the remaining
      // items" is a nudge; naming the next item is something the reader can act on before lunch.
      body: `Phase ${i.phase} · ${STATUS_LABEL[i.status as keyof typeof STATUS_LABEL] ?? i.status}\nNext: ${i.nextAction}\nComplete the onboarding plan: it is in your tasks.`,
    });
  }
  return out;
}

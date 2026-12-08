/**
 * What a seller WROTE about an activity, as one text (2026-12-08: "in every report of the system we
 * need to see the report of the seller text, what report he write about this activities").
 *
 * The words are spread over several boxes. A visit, call or text plan has a report with four of them
 * (summary, result / next action, problems, next plan) and, beside it, the conversation log, the
 * outcome note, the reason given when a check-in was not possible and the note of the confirmation
 * call. An office visit has its own four. Every list that shows activities reads them through this file, so the same visit
 * reads the same on the Dashboard, the Manager Report, CRM 360 and the Visits page, and a box added
 * later is added once.
 *
 * The report comes first and its summary has no label: it is the report. Each other part says which
 * box it came from. The note typed while PLANNING is not a report, so it is used only when nothing was
 * reported, and it is labelled.
 */

/** The VisitPlan columns `planWritten` reads. Spread into a Prisma `select`. */
export const PLAN_WRITTEN_SELECT = {
  note: true, outcomeNote: true, callNote: true, checkinSkippedReason: true,
  report: { select: { id: true, summary: true, conversation: true, problems: true, actionPlan: true } },
} as const;

/** The OfficeVisit columns `officeVisitWritten` reads. */
export const OFFICE_VISIT_WRITTEN_SELECT = { note: true, result: true, nextAction: true, feedback: true } as const;

type Text = string | null | undefined;
export interface PlanWords {
  note?: Text; outcomeNote?: Text; callNote?: Text; checkinSkippedReason?: Text;
  report?: { summary?: Text; conversation?: Text; problems?: Text; actionPlan?: Text } | null;
}
export interface OfficeVisitWords { note?: Text; result?: Text; nextAction?: Text; feedback?: Text }

/** Marks the system writes into the note itself. They are not something a person wrote. */
export function withoutSystemTags(v: Text): string {
  return (typeof v === 'string' ? v : '')
    .replace(/\[matrix\]/gi, '').replace(/\[AssignmentPlan:[^\]]*\]/gi, '').replace(/AI auto-plan/gi, '')
    .trim();
}

/** One line per part; the same words in two boxes are shown once. */
function join(parts: Array<[label: string, text: Text]>): string | null {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const [label, raw] of parts) {
    const text = withoutSystemTags(raw);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    lines.push(label ? `${label}: ${text}` : text);
  }
  return lines.length ? lines.join('\n') : null;
}

/** The seller's words on a visit, call or text plan; null when nothing was written. */
export function planWritten(p: PlanWords, conversation?: Text): string | null {
  const written = join([
    ['', p.report?.summary],
    ['Result / next action', p.report?.conversation],
    ['Problems', p.report?.problems],
    ['Next plan', p.report?.actionPlan],
    ['Conversation', conversation],
    ['Outcome note', p.outcomeNote],
    ['No check-in', p.checkinSkippedReason],
    ['Confirmation call', p.callNote],
  ]);
  return written ?? join([['Plan note', p.note]]);
}

/** The words on an office visit: what it was about, our result, what comes next, what the customer said. */
export function officeVisitWritten(v: OfficeVisitWords): string | null {
  return join([['', v.note], ['Result', v.result], ['Next action', v.nextAction], ['Feedback', v.feedback]]);
}

interface ConversationRow { visitPlanId: string | null; topic: Text; details: Text; customerNeeds: Text; result: Text; nextAction: Text }
type ConversationDb = { conversationLog: { findMany: (a: any) => Promise<ConversationRow[]> } };

/** Plan ids asked for in one query. A year of plans is more than a database statement takes at once. */
const IDS_PER_READ = 5000;

/**
 * The latest conversation log of each plan, as text. `conversation_logs` names its plan by id without
 * a relation, so it cannot be part of the plan's own select.
 *
 * Fails soft and says so through `failed`: a list without the conversation logs is still the list.
 */
export async function readPlanConversations(
  db: ConversationDb, planIds: string[], failed: (why: string) => void = () => undefined,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < planIds.length; i += IDS_PER_READ) {
    let logs: ConversationRow[] = [];
    try {
      logs = await db.conversationLog.findMany({
        where: { visitPlanId: { in: planIds.slice(i, i + IDS_PER_READ) } },
        orderBy: { createdAt: 'desc' },
        select: { visitPlanId: true, topic: true, details: true, customerNeeds: true, result: true, nextAction: true },
      });
    } catch (e) {
      failed((e as Error).message);
      return out;
    }
    for (const c of logs) {
      if (!c.visitPlanId || out.has(c.visitPlanId)) continue;
      const text = [c.topic, c.details, c.customerNeeds, c.result, c.nextAction].map(withoutSystemTags).filter(Boolean).join(' · ');
      if (text) out.set(c.visitPlanId, text);
    }
  }
  return out;
}

/** For a list that can hold thousands of rows: the text cut to a length, marked when it was cut. */
export function shortWritten(text: string | null, max: number): string | null {
  return text && text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** The words of a search. Every one must be found, as in the page's own search boxes (web `textMatch`). */
export function searchWords(search: Text): string[] {
  return (search ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** One word looked for in the same boxes, for a list that searches in the database: conditions for an OR. */
export function planWrittenContains(word: string) {
  const has = { contains: word, mode: 'insensitive' as const };
  return [
    { report: { is: { OR: [{ summary: has }, { conversation: has }, { problems: has }, { actionPlan: has }] } } },
    { outcomeNote: has }, { checkinSkippedReason: has }, { callNote: has }, { note: has },
  ];
}
export function officeVisitWrittenContains(word: string) {
  const has = { contains: word, mode: 'insensitive' as const };
  return [{ note: has }, { result: has }, { nextAction: has }, { feedback: has }];
}

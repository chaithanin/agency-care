/**
 * What the search agent answers (`POST /search-agent/ask`): the browser's copy of the reply types in
 * api/src/search-agent/search-agent.rules.ts. No React here.
 */

export type RecordType = 'customer' | 'deal' | 'agency' | 'project' | 'user';

export interface PageCard { kind: 'page'; title: string; path: string; group: string; hint: string }
export interface RecordCard { kind: 'record'; type: RecordType; id: string; title: string; subtitle: string; link: string }
export interface FigureRow { label: string; value: number | string | null; format: 'count' | 'money' | 'date' | 'text'; hint?: string }
export interface FiguresCard { kind: 'figures'; title: string; link: string; rows: FigureRow[] }
export interface TaskCard {
  kind: 'task'; id: string; title: string; status: string; dueDate: string | null;
  overdueDays: number; agencyName: string | null; customerName: string | null;
}
export type AgentCard = PageCard | RecordCard | FiguresCard | TaskCard;

export interface SummaryRow { label: string; value: string }

export interface AddTaskBody {
  title: string; dueDate?: string; dueTime?: string; priority: 'medium'; visibility: 'managers';
  agencyId?: string; customerLeadId?: string; customerName?: string;
}

export type PreparedAction =
  | { kind: 'add_task'; summary: SummaryRow[]; body: AddTaskBody; needs: string | null }
  | { kind: 'add_information'; summary: SummaryRow[]; prefill: { type: string; agencyId: string | null; note: string } }
  | { kind: 'update_task'; summary: SummaryRow[]; taskId: string; title: string };

export interface AgentReply {
  text: string;
  cards: AgentCard[];
  action: PreparedAction | null;
  source: string | null;
  tool: string | null;
  refused: boolean;
  via: 'ai' | 'words';
}

/** One line of the chat, kept in the browser for this tab (no table): what the person asked, and what came back. */
export type ChatLine =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'agent'; reply: AgentReply; done?: 'confirmed' | 'cancelled' }
  | { id: string; role: 'error'; text: string };

/**
 * The fields of an action's body that Confirm may send, and nothing else: whatever the reply holds,
 * `POST /tasks` gets only what Add task itself sends.
 */
export function taskBodyToSend(b: AddTaskBody): AddTaskBody {
  const out: AddTaskBody = { title: String(b.title ?? '').slice(0, 200), priority: 'medium', visibility: 'managers' };
  if (b.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(b.dueDate)) out.dueDate = b.dueDate;
  if (out.dueDate && b.dueTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.dueTime)) out.dueTime = b.dueTime;
  if (b.agencyId) out.agencyId = String(b.agencyId);
  if (b.customerLeadId) out.customerLeadId = String(b.customerLeadId);
  if (b.customerName) out.customerName = String(b.customerName).slice(0, 200);
  return out;
}

/**
 * Marketing Content Planner (owner, 2026-12-30): what the page and the server say to each other.
 * The rules are the server's (api/src/marketing-content/marketing-content.rules.ts); the page only shows them.
 */

export interface PersonRef { id: string; name: string; photoUrl: string | null }
export interface PlannerPerson extends PersonRef { role: string; team: boolean; approver: boolean }
export interface Option { code: string; name: string }

export type Status = 'draft' | 'copy_ready' | 'design_ready' | 'waiting_approval' | 'changes_asked' | 'approved' | 'published' | 'cancelled';
export type Action = 'copy_ready' | 'design_ready' | 'submit' | 'approve' | 'ask_changes' | 'publish' | 'cancel' | 'reopen';

export interface ContentItem {
  id: string; title: string; category: string; categoryName: string; approach: string; approachLabel: string;
  channels: string[]; project: string | null; status: Status; statusLabel: string;
  publishAt: string | null; publishDay: string | null; publishTime: string | null; copyDueOn: string | null; designDueOn: string | null;
  owner: PersonRef | null; designer: PersonRef | null; approver: PersonRef | null; createdBy: PersonRef | null;
  copyText: string; hashtags: string | null; visualGuide: string; canvaUrl: string | null; canvaEmbed: string | null;
  budget: number | null; budgetNote: string | null; marketingBudgetId: string | null;
  planId: string | null; publishedUrl: string | null; publishedAt: string | null;
  version: number; submittedAt: string | null; decidedAt: string | null; decidedBy: PersonRef | null; decisionNote: string | null;
  files: number; late: { copy: boolean; design: boolean; publish: boolean };
  /** late: how many days late the step this button finishes is today (more than 0: the reason is asked first) */
  actions: { action: Action; missing: string | null; late?: number; due?: string | null }[];
  /** Its type of work (owner, 2026-12-31) and that type's steps, as its people call them. */
  section?: string | null; sectionName?: string | null; steps?: { kind: string; label: string }[];
  decisions?: { version: number; decision: 'approved' | 'rejected'; note: string | null; at: string; by: PersonRef }[];
  reapprove?: boolean;
}

export interface PlannerMeta {
  categories: Option[]; approaches: Option[]; channels: Option[]; statuses: Option[];
  people: PlannerPerson[]; budgets: { id: string; name: string; approved: number | null }[];
  canva: { connected: boolean; note: string };
  /** The types of work and the role slots (owner, 2026-12-31): see contentTeam.ts. */
  sections?: SectionInfo[]; roles?: RoleInfo[]; canChangeRoles?: string[]; viewerLeads?: boolean; viewerIsManager?: boolean;
}
export interface SectionInfo {
  code: string; name: string; steps: { kind: string; label: string }[]; needsCategory: boolean; role: string | null;
  /** where its work goes now: the role's holder, or the Marketing manager while the role is open */
  routeTo: { userId: string; as: 'design' | 'write' } | null;
}
export interface RoleInfo { code: string; name: string; sections: string[]; holderId: string | null }

export interface ListResult { from: string; to: string; items: ContentItem[]; budget: { total: number; items: number }; more: boolean }

export interface Duty { itemId: string; title: string; status: Status; kind: string; label: string; due: string | null; overdue: boolean; today: boolean }
export type TimeWindow = 'today' | 'week' | 'plan';
export interface DutiesResult {
  person: PersonRef | null; today: string; overdue: Duty[]; dueToday: Duty[]; upcoming: Duty[]; later: Duty[];
  /** Today / This week / This plan (owner, 2026-12-31): late first, then by due day */
  window?: { kind: TimeWindow; today: string; from: string; to: string };
  time?: { list: Duty[]; late: number; count: number; undated: Duty[]; busiest: { day: string; count: number }[]; days: { day: string; count: number }[] };
  canPick?: boolean;
}
export interface TeamLine { person: PersonRef; team: boolean; today: number; overdue: number; open: number; published: number; onTime: number; decided: number; duties: Duty[] }
export interface TeamResult {
  from: string; to: string; today: string; lines: TeamLine[]; viewerLeads: boolean;
  /** the five role slots in order (owner, 2026-12-31), then whoever else has work */
  roles?: { role: string; label: string; sections: Option[]; holderId: string | null; routesToId: string | null }[];
  others?: string[]; canChangeRoles?: string[];
}

export interface Plan {
  id: string; title: string; category: string; approach: string; channels: string[]; project: string | null; section?: string | null;
  ownerId: string; designerId: string | null; approverId: string | null; copyText: string; visualGuide: string;
  budget: number | null; repeat: 'weekly' | 'monthly'; weekdays: number[]; monthDay: number | null; time: string;
  copyLeadDays: number; designLeadDays: number; startsOn: string; endsOn: string | null; active: boolean; madeUntil: string | null;
  owner: PersonRef | null; designer: PersonRef | null; approver: PersonRef | null; next: string[]; items: number;
}

/** The board's columns, in the order work moves. Cancelled is kept off the board unless asked for. */
export const BOARD: Status[] = ['draft', 'copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved', 'published'];

export const STATUS_COLOR: Record<Status, string> = {
  draft: '#78909C', copy_ready: '#0288D1', design_ready: '#7B1FA2', waiting_approval: '#F57C00',
  changes_asked: '#D32F2F', approved: '#2E7D32', published: '#1B5E20', cancelled: '#9E9E9E',
};

export const ACTION_LABEL: Record<Action, string> = {
  copy_ready: 'Copy ready', design_ready: 'Design ready', submit: 'Send for approval', approve: 'Approve',
  ask_changes: 'Ask for changes', publish: 'Mark published', cancel: 'Cancel item', reopen: 'Reopen',
};

/** The steps a piece of content goes through, for the strip at the top of an item. */
export const STEPS: { status: Status; label: string }[] = [
  { status: 'draft', label: 'Draft' }, { status: 'copy_ready', label: 'Copy' }, { status: 'design_ready', label: 'Design' },
  { status: 'waiting_approval', label: 'Approval' }, { status: 'approved', label: 'Approved' }, { status: 'published', label: 'Published' },
];
export function stepIndex(s: Status): number {
  if (s === 'changes_asked') return 3;
  if (s === 'cancelled') return -1;
  return STEPS.findIndex((x) => x.status === s);
}

const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "5 Jan" for a YYYY-MM-DD day. */
export const shortDay = (d: string | null | undefined) => (d ? SHORT.format(new Date(`${d}T00:00:00Z`)) : '');
/** "Mon 5 Jan". */
export const longDay = (d: string | null | undefined) => (d ? LONG.format(new Date(`${d}T00:00:00Z`)) : '');
export const baht = (n: number | null | undefined) => (n == null ? '' : `฿${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);

/** Today in Bangkok, YYYY-MM-DD. */
export const todayBkk = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
/** The first and last day of a YYYY-MM month. */
export function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What a visual guideline should say: shown in the empty box so nobody starts from nothing. */
export const GUIDE_HINT = 'Size and format (e.g. 1080×1350 feed, 1080×1920 story)\nMood and style\nColours and fonts (brand kit)\nMust show: logo, price, project photo, QR / contact\nDon\'ts';

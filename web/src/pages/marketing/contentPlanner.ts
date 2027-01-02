/**
 * Marketing Content Planner (owner, 2026-12-30): what the page and the server say to each other.
 * The rules are the server's (api/src/marketing-content/marketing-content.rules.ts); the page only shows them.
 */

export interface PersonRef { id: string; name: string; photoUrl: string | null }
export interface PlannerPerson extends PersonRef { role: string; team: boolean; approver: boolean }
export interface Option { code: string; name: string }
/** A category with its colour and the words on it (owner, 2027-01-01: "every category need to have different color"). */
export interface CategoryOption extends Option { color?: string; ink?: string }

export type Status = 'draft' | 'copy_ready' | 'design_ready' | 'waiting_approval' | 'changes_asked' | 'approved' | 'published' | 'cancelled';
export type Action = 'copy_ready' | 'design_ready' | 'submit' | 'approve' | 'ask_changes' | 'publish' | 'cancel' | 'reopen' | 'to_draft';
/** What a drop asks before it is made: what needs to change, the link to the post, or a yes to cancel. */
export type MoveAsk = 'note' | 'url' | 'confirm' | null;
export interface Move {
  to: Status; missing: string | null; asks: MoveAsk;
  /** How late the latest step of this move is today (more than 0: the reason is asked first, as on a button), and when it was due. */
  late?: number; due?: string | null;
}

/** What a card shows of a file: a photo is a picture, a video or PDF opens in place, anything else is a chip. */
export type FileKind = 'image' | 'video' | 'pdf' | 'file';
/** One file on an item, as its card has it (never its storage path). */
export interface CardFile { id: string; name: string; kind: FileKind; type: string; size: number; by: PersonRef | null; at: string }

export interface ContentItem {
  id: string; title: string; category: string; categoryName: string; approach: string; approachLabel: string;
  /** Its category's colour and the words on it; optional: an older server sends none. */
  categoryColor?: string | null; categoryInk?: string | null;
  channels: string[]; project: string | null; status: Status; statusLabel: string;
  publishAt: string | null; publishDay: string | null; publishTime: string | null; copyDueOn: string | null; designDueOn: string | null;
  owner: PersonRef | null; designer: PersonRef | null; approver: PersonRef | null; createdBy: PersonRef | null;
  /** Others tagged on it (owner, 2026-12-31): they see it in their duties and may move it along. */
  tagged: PersonRef[];
  copyText: string; hashtags: string | null; visualGuide: string; canvaUrl: string | null; canvaEmbed: string | null;
  budget: number | null; budgetNote: string | null; marketingBudgetId: string | null;
  /** How long its work takes, all steps, in minutes (owner, 2026-12-31); null: not said yet. Optional: an older server sends none. */
  estimateMinutes?: number | null;
  planId: string | null; publishedUrl: string | null; publishedAt: string | null;
  version: number; submittedAt: string | null; decidedAt: string | null; decidedBy: PersonRef | null; decisionNote: string | null;
  files: number; late: { copy: boolean; design: boolean; publish: boolean };
  /** late: how many days late the step this button finishes is today (more than 0: the reason is asked first) */
  actions: { action: Action; missing: string | null; late?: number; due?: string | null }[];
  /** Its type of work (owner, 2026-12-31) and that type's steps, as its people call them. */
  section?: string | null; sectionName?: string | null; steps?: { kind: string; label: string }[];
  /** The columns its card may be dragged to, each with the reason it may not (the server's moveOptions). */
  moves: Move[];
  /**
   * Every file on it, photos first, oldest first: the first photo is the card's cover (owner,
   * 2026-12-31). Each is fetched with the reader's token when its card is on screen, never a public link.
   * Optional: a page newer than its server still draws a card from `files` alone.
   */
  attachments?: CardFile[];
  /** The newest chat line or change, for the card. */
  update: { kind: 'chat' | 'moved' | 'edited' | 'made'; text: string; at: string; by: PersonRef | null } | null;
  decisions?: { version: number; decision: 'approved' | 'rejected'; note: string | null; at: string; by: PersonRef }[];
  reapprove?: boolean;
  /**
   * The places an open position holds on it (owner, 2027-01-02: "Read it as the position's"): its writer
   * or designer is stored as the Marketing manager, but it is the position's work, and she approves it.
   * Null or absent: every place is its person's.
   */
  held?: HeldInfo | null;
}

/** The places an open position holds on an item or plan, and who approves it when no approver is picked. */
export interface HeldInfo { write: { code: string; name: string } | null; design: { code: string; name: string } | null; approver: PersonRef | null }

export interface PlannerMeta {
  categories: CategoryOption[]; approaches: Option[]; channels: Option[]; statuses: Option[];
  /** Whether this person may load the monthly plan (a manager or the Marketing manager). */
  canLoadPlan?: boolean;
  people: PlannerPerson[]; budgets: { id: string; name: string; approved: number | null }[];
  canva: { connected: boolean; note: string };
  /** The types of work and the role slots (owner, 2026-12-31): see contentTeam.ts. */
  sections?: SectionInfo[]; roles?: RoleInfo[]; canChangeRoles?: string[]; viewerLeads?: boolean; viewerIsManager?: boolean;
  canAddPositions?: boolean; canEditPositions?: boolean;
}
export interface SectionInfo {
  code: string; name: string; steps: { kind: string; label: string }[]; needsCategory: boolean; role: string | null;
  /** where its work goes now: the role's holder, or the Marketing manager while the role is open */
  routeTo: { userId: string; as: 'design' | 'write' } | null;
  /** The open positions its writer's and designer's places belong to now (2027-01-02); optional: an older server sends none. */
  open?: OpenRoles;
}
/** The open positions a type of work's two places belong to (the server's marketing-team.rules.ts openRolesOf). */
export interface OpenRoles { write: string | null; writeDoes: 'write' | 'design' | null; design: string | null }
export interface RoleInfo {
  code: string; name: string; sections: string[]; holderId: string | null;
  /** What it does on its items (positions, 2027-01-01). */
  does?: 'write' | 'design';
  /** The other types of work whose pictures it makes (the Graphic Designer: posts and ads); optional: an older server sends none. */
  designsOn?: string[];
}

export interface ListResult { from: string; to: string; items: ContentItem[]; budget: { total: number; items: number }; more: boolean }

export interface Duty {
  itemId: string; title: string; status: Status; kind: string; label: string; due: string | null; overdue: boolean; today: boolean;
  /** The item's type of work (post, design, video, SEO...), when it has one. */
  section?: string;
  /** The item's category: the duty's colour, as on the Calendar. */
  category?: string;
  /** The item's project, when it has one. */
  project?: string;
  /** The item's time, on the one line of theirs that carries its work; null: not said yet; absent: no hours on this line. */
  minutes?: number | null;
  /** Whose duty it is, on a group's list (All, Team, Marketing team); absent on one person's. */
  userId?: string;
}
export type TimeWindow = 'today' | 'week' | 'plan';
export interface DutiesResult {
  person: PersonRef | null; today: string; overdue: Duty[]; dueToday: Duty[]; upcoming: Duty[]; later: Duty[];
  /** Today / This week / This month (owner, 2026-12-31; "This plan" until 2027-01-02): late first, then by due day */
  window?: { kind: TimeWindow; today: string; from: string; to: string };
  time?: {
    list: Duty[]; late: number; count: number; undated: Duty[];
    busiest: { day: string; count: number; minutes?: number }[]; days: { day: string; count: number; minutes?: number }[];
    /** The minutes of it all, and how many items have no time yet (so a total is never read as more than it is). */
    minutes?: number; noTime?: number;
  };
  canPick?: boolean;
  /** Asked for with from and to (My duties' sliding day strip, 2027-01-02): their duties due on those days, late ones on their own day. */
  strip?: { from: string; to: string; duties: Duty[] };
  /** Asked for with who (All, Team, Marketing team; 2027-01-02): the group, its people; each duty says whose. */
  group?: { who: 'all' | 'team' | 'marketing'; label: string; people: PersonRef[] };
}
export interface TeamLine {
  person: PersonRef; team: boolean; today: number; overdue: number; open: number; published: number; onTime: number; decided: number; duties: Duty[];
  /** Of the open ones, how many wait for their decision (2027-01-02); optional: an older server sends none. */
  toApprove?: number;
}
export interface TeamResult {
  from: string; to: string; today: string; lines: TeamLine[]; viewerLeads: boolean;
  /** the five role slots in order (owner, 2026-12-31), then whoever else has work */
  roles?: {
    role: string; label: string; sections: Option[]; holderId: string | null; routesToId: string | null; does?: 'write' | 'design'; openWork?: number;
    /** While it is open (2027-01-02): its own figures and list, and the Marketing manager, who approves its work. */
    openLine?: TeamLine | null; approverId?: string | null;
  }[];
  others?: string[]; canChangeRoles?: string[];
  /** Who may add a position or a team member, and who may change or retire a position (2027-01-01). */
  canAddPositions?: boolean; canEditPositions?: boolean;
}

export interface Plan {
  id: string; title: string; category: string; approach: string; channels: string[]; project: string | null; section?: string | null;
  ownerId: string; designerId: string | null; approverId: string | null; copyText: string; visualGuide: string;
  budget: number | null; repeat: 'weekly' | 'monthly'; weekdays: number[]; monthDay: number | null; time: string;
  copyLeadDays: number; designLeadDays: number; startsOn: string; endsOn: string | null; active: boolean; madeUntil: string | null;
  owner: PersonRef | null; designer: PersonRef | null; approver: PersonRef | null; next: string[]; items: number;
  /** The places an open position holds on the cards it makes (2027-01-02), as on an item. */
  held?: HeldInfo | null;
}

/** A plan's day that has no card yet (the calendar draws it dashed until its card is made). */
export interface PlannedDay { planId: string; day: string; time: string; title: string; category: string; section: string | null }

/** The GTG monthly plan, as it would be loaded now (GET /marketing-content/plans/template). */
export interface TemplatePlan {
  key: string; title: string; category: string; categoryName: string; color: string; ink: string;
  section: string; sectionName: string; role: string; roleName: string; designerRole: string | null; designerRoleName: string | null;
  writer: { person: PersonRef | null; via: 'holder' | 'manager' | 'nobody' | 'you' } | null;
  designer: { person: PersonRef | null; via: 'holder' | 'manager' | 'nobody' | 'you' } | null;
  when: string; channels: string[]; brief: string; copyLeadDays: number; designLeadDays: number; exists: boolean; first: string[];
  /** How many pieces one card is (the "· N" of its title), and its project when it is one project's. */
  count?: number; project?: string | null;
}
export interface MonthlyTemplate {
  startsOn: string; today: string; nextMonth: string; canLoad: boolean; plans: TemplatePlan[];
  categories: (CategoryOption & { missing: boolean })[];
  maxCount?: number;
}

// ── a plan's amount (owner, 2027-01-02: "fix the amount of the post, increase or decrease") ──────

/** The most pieces one card of a plan can be (as the server says). */
export const MAX_PLAN_COUNT = 50;

/** "Google My Business · 13" → 13; a title with no "· N" is one piece. */
export const countOfTitle = (title: string): number => {
  const m = /·\s*(\d+)\s*$/.exec(title.trim());
  return m ? Number(m[1]) : 1;
};

/** The title for an amount: "· N" from 2, none for one piece. */
export function titleWithCount(title: string, count: number): string {
  const n = Math.min(MAX_PLAN_COUNT, Math.max(1, Math.round(count)));
  const base = title.trim().replace(/\s*·\s*\d+\s*$/, '');
  return n > 1 ? `${base} · ${n}` : base;
}

/** The colour a category is drawn in; grey for one with none (or an older server). */
export const NO_COLOR = '#9E9E9E';
export function categoryLook(cats: Map<string, CategoryOption>, code: string | null | undefined, own?: { color?: string | null; ink?: string | null }) {
  const c = code ? cats.get(code) : undefined;
  const color = own?.color || c?.color || NO_COLOR;
  return { color, ink: own?.ink || c?.ink || '#FFFFFF', name: c?.name ?? code ?? '' };
}

/** "Every Mon, Thu at 10:00", "Every month on day 1 (or the next working day) at 09:00". */
export function repeatWords(p: Pick<Plan, 'repeat' | 'weekdays' | 'monthDay' | 'time'>): string {
  if (p.repeat === 'weekly') {
    if (p.weekdays.length === 7) return `Every day at ${p.time}`;
    return `Every ${[...p.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAYS[d]).join(', ')} at ${p.time}`;
  }
  const working = p.weekdays.length > 0;
  const day = p.monthDay === 31 ? 'the last day' : p.monthDay === 1 && working ? 'the first working day' : `day ${p.monthDay}`;
  return `Every month on ${day}${working && p.monthDay !== 1 ? ' (or the next working day)' : ''} at ${p.time}`;
}

/**
 * The repeat plans under the position each belongs to (owner, 2027-01-01: "set recurring task under
 * each position"): the role of its type of work, in the role slots' order; plans with no type last.
 */
export function plansByPosition<P extends { section?: string | null }>(plans: P[], sections: SectionInfo[] = [], roles: RoleInfo[] = []) {
  const roleOf = new Map(sections.map((s) => [s.code, s.role]));
  const groups = roles.map((r) => ({ role: r.code as string | null, name: r.name, holderId: r.holderId, plans: [] as P[] }));
  const none = { role: null as string | null, name: 'No type of work yet', holderId: null as string | null, plans: [] as P[] };
  for (const p of plans) {
    const role = p.section ? roleOf.get(p.section) ?? null : null;
    (groups.find((g) => g.role === role) ?? none).plans.push(p);
  }
  return [...groups, none].filter((g) => g.plans.length);
}

/**
 * A new repeat plan opened from a calendar day (owner, 2027-01-01): it starts that day, every week on
 * that weekday; switched to every month, it is that day of the month.
 */
export function planSeedOfDay(day: string): { startsOn: string; repeat: 'weekly'; weekdays: number[]; monthDay: string } {
  return { startsOn: day, repeat: 'weekly', weekdays: [new Date(`${day}T00:00:00Z`).getUTCDay()], monthDay: String(Number(day.slice(8))) };
}

/**
 * A new item or plan opened for a position (owner, 2027-01-01): its first type of work (the form can
 * change it), and its person as the server routes it: the holder, or the Marketing manager while it is
 * open, as writer, or as designer for a position that designs.
 */
export function sectionSeed(meta: Pick<PlannerMeta, 'sections'>, section: string): { section: string; ownerId?: string; designerId?: string } {
  const route = meta.sections?.find((x) => x.code === section)?.routeTo;
  if (route?.as === 'write') return { section, ownerId: route.userId };
  if (route?.as === 'design') return { section, designerId: route.userId };
  return { section };
}

// ── an open position's places (owner, 2027-01-02) ───────────────────────────────────────────────

/** An open position standing in a person's place, as the server names it ("position:video_creation"): never a person. */
export const POSITION_REF = 'position:';
export const isPositionRef = (id: string | null | undefined): id is string => typeof id === 'string' && id.startsWith(POSITION_REF);
export const positionRef = (code: string) => `${POSITION_REF}${code}`;
export const MANAGER_POSITION = 'marketing_manager';

/**
 * The places of a form an open position holds, by the server's rule (marketing-team.rules.ts placesOf,
 * which a test runs side by side with this one): the writer's place is the open position's when its
 * writer is the Marketing manager, the designer's likewise; an empty designer follows the writer; a
 * position that designs holds the writing only with its design. The form keeps her id as stored.
 */
export function heldPlaces(
  f: { section?: string | null; ownerId?: string | null; designerId?: string | null },
  meta: Pick<PlannerMeta, 'sections' | 'roles'>,
): { write: string | null; design: string | null; managerId: string | null } {
  const managerId = meta.roles?.find((r) => r.code === MANAGER_POSITION)?.holderId ?? null;
  const roles = f.section ? meta.sections?.find((x) => x.code === f.section)?.open : undefined;
  if (!managerId || !roles) return { write: null, design: null, managerId };
  const designerId = f.designerId || null;
  if (designerId == null) {
    const write = f.ownerId === managerId ? roles.write : null;
    return { write, design: write, managerId };
  }
  const design = designerId === managerId ? roles.design : null;
  const write = f.ownerId === managerId && roles.write && (roles.writeDoes !== 'design' || design === roles.write) ? roles.write : null;
  return { write, design, managerId };
}

/** The name an open position shows in a person's place: "Video Creation (open)". */
export function openName(meta: Pick<PlannerMeta, 'roles'>, code: string): string {
  return `${meta.roles?.find((r) => r.code === code)?.name ?? code} (open)`;
}

/**
 * A card's writer, designer and approver as they are read (2027-01-02): an open position in the places
 * it holds ("Video Creation (open)"), and the Marketing manager as its approver when nobody is picked.
 */
export function cardPeople(it: Pick<ContentItem, 'owner' | 'designer' | 'approver' | 'held'>): { owner: PersonRef | null; designer: PersonRef | null; approver: PersonRef | null } {
  const h = it.held;
  const pos = (x: { code: string; name: string }) => ({ id: positionRef(x.code), name: `${x.name} (open)`, photoUrl: null });
  return {
    owner: h?.write ? pos(h.write) : it.owner,
    designer: h?.design && it.designer ? pos(h.design) : it.designer,
    approver: it.approver ?? h?.approver ?? null,
  };
}

/**
 * Whether a card is a person's (the Board's person filter), as the server reads it: an open position's
 * place is the position's (position:<code>), not the Marketing manager's. Her approving that work is
 * not a place on it (it would list all of it under her again); the Team tab counts it as "To approve".
 */
export function isOnItem(it: Pick<ContentItem, 'owner' | 'designer' | 'approver' | 'held'>, personId: string): boolean {
  const h = it.held;
  if (isPositionRef(personId)) {
    const code = personId.slice(POSITION_REF.length);
    return !!h && (h.write?.code === code || h.design?.code === code);
  }
  const owner = h?.write ? null : it.owner?.id;
  const designer = h?.design ? null : it.designer?.id;
  return [owner, designer, it.approver?.id].includes(personId);
}

/**
 * The links of a published card, one per line (owner, 2027-01-01: a card of eleven Stories has eleven);
 * a note typed for print or offline is not a link, and is returned as the note.
 */
export function linksOf(publishedUrl: string | null | undefined): { links: string[]; note: string | null } {
  const lines = (publishedUrl ?? '').split(/\s+/).map((x) => x.trim()).filter(Boolean);
  const links = lines.filter((l) => /^https:\/\/\S+$/i.test(l));
  return links.length && links.length === lines.length ? { links, note: null } : { links: [], note: (publishedUrl ?? '').trim() || null };
}
/** How many links are in what was typed so far, for the field's helper. */
export const linkCount = (typed: string) => typed.split(/[\s,]+/).filter((x) => /^https:\/\/\S+$/i.test(x)).length;

/** A column's name, short enough for a phone's chip. */
export const SHORT_STATUS: Record<Status, string> = {
  draft: 'Draft', copy_ready: 'Copy ready', design_ready: 'Design ready', waiting_approval: 'Waiting approval',
  changes_asked: 'Changes asked', approved: 'Approved', published: 'Published', cancelled: 'Cancelled',
};

/** Late on any of its days, while it is still to be done. */
export const anyLate = (it: Pick<ContentItem, 'status' | 'late'>) => it.status !== 'published' && it.status !== 'cancelled' && (it.late.copy || it.late.design || it.late.publish);

/** The board's columns, in the order work moves. Cancelled is kept off the board unless asked for. */
export const BOARD: Status[] = ['draft', 'copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved', 'published'];

export const STATUS_COLOR: Record<Status, string> = {
  draft: '#78909C', copy_ready: '#0288D1', design_ready: '#7B1FA2', waiting_approval: '#F57C00',
  changes_asked: '#D32F2F', approved: '#2E7D32', published: '#1B5E20', cancelled: '#9E9E9E',
};

export const ACTION_LABEL: Record<Action, string> = {
  copy_ready: 'Copy ready', design_ready: 'Design ready', submit: 'Send for approval', approve: 'Approve',
  ask_changes: 'Ask for changes', publish: 'Mark published', cancel: 'Cancel item', reopen: 'Reopen', to_draft: 'Back to Draft',
};

/**
 * What taking an item back to Draft undoes, asked before it is done: its approval (it is approved
 * again before it goes out) or the request waiting with the approver. Null when it undoes nothing of theirs.
 */
export function backToDraftWarning(status: Status): string | null {
  if (status === 'approved') return 'Its approval no longer counts: it goes to the approver again before it goes out.';
  if (status === 'waiting_approval') return 'The approval request is taken back: the approver no longer has it waiting.';
  return null;
}

/** The steps a piece of content goes through, for the strip at the top of an item. */
export const STEPS: { status: Status; label: string }[] = [
  { status: 'draft', label: 'Draft' }, { status: 'copy_ready', label: 'Copy' }, { status: 'design_ready', label: 'Design' },
  // "For approval" (owner, 2027-01-02, on the strip of a Content item: "change to be 'For approval'")
  { status: 'waiting_approval', label: 'For approval' }, { status: 'approved', label: 'Approved' }, { status: 'published', label: 'Published' },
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

// ── the Board as a pipeline (owner, 2026-12-31) ─────────────────────────────────────────────────

/**
 * What happens when a card is dropped on a column: refused with the reason (it snaps back), asked
 * for something first, or made. Nothing is decided here: the server's rules said which columns it
 * may go to (`moves`), and the server checks again when it is moved.
 */
export function dropOutcome(
  it: Pick<ContentItem, 'status' | 'moves'>, to: string,
): { refused: string } | { asks: MoveAsk; late: number; due: string | null } | null {
  if (to === it.status) return null;
  const m = it.moves.find((x) => x.to === to);
  if (!m) return { refused: 'It cannot go there' };
  return m.missing ? { refused: m.missing } : { asks: m.asks, late: m.late ?? 0, due: m.due ?? null };
}

// ── how long the work takes (owner, 2026-12-31: "Yes, add the column") ───────────────────────────

/** The longest one item's work may be: a week, in hours (the server's MAX_ESTIMATE_MINUTES). */
export const MAX_ESTIMATE_HOURS = 168;
/** "1.5" hours → 90 minutes; empty → null. Anything else goes as typed, for the server to say what is wrong. */
export function minutesOfHours(hours: string): number | string | null {
  const t = hours.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 60) : t;
}
/** 90 minutes → "1.5" for the field; null → "". */
export const hoursOfMinutes = (m: number | null | undefined) => (m == null ? '' : String(Math.round((m / 60) * 100) / 100));
/** "≈ 2.5 h", "≈ 45 min": time to plan with, rounded to the half hour (to 5 minutes under an hour). */
export function hoursText(minutes: number): string {
  if (minutes < 60) return `≈ ${Math.max(5, Math.round(minutes / 5) * 5)} min`;
  const h = Math.round(minutes / 30) / 2;
  return `≈ ${h} h`;
}

/** The fewest letters a delay reason has (the server's MIN_DELAY_REASON). */
export const MIN_DELAY_REASON = 3;
/** "2 days late" */
export const lateWords = (days: number) => `${days} day${days === 1 ? '' : 's'} late`;

/** The channels whose published piece has no link to paste: every other one has (the server's ONLINE). */
export const NO_LINK_CHANNELS: readonly string[] = ['print', 'other', 'email'];
/** A publish link is needed when it goes out on a channel with a link (the server's ONLINE). */
export const needsLink = (channels: string[]) => channels.some((c) => !NO_LINK_CHANNELS.includes(c));

/** "09:12" today, "Yesterday", or "31 Dec": when the card's latest update happened, Bangkok time. */
export function whenShort(iso: string, today = todayBkk()): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  const bkk = new Date(t.getTime() + 7 * 3_600_000).toISOString();
  const day = bkk.slice(0, 10);
  if (day === today) return bkk.slice(11, 16);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return day === yesterday ? 'Yesterday' : shortDay(day);
}

/**
 * What "See more" opens on a card, without opening the item: its copy, guideline, days and money,
 * each row only when it has something to say. The people are drawn beside it with their faces.
 */
export function seeMoreRows(it: ContentItem, channelName: (code: string) => string): { label: string; text: string }[] {
  const rows: { label: string; text: string }[] = [];
  const add = (label: string, text: string | null | undefined) => { if (text && text.trim()) rows.push({ label, text: text.trim() }); };
  add('Copy', it.copyText);
  add('Hashtags', it.hashtags);
  add('Visual guideline', it.visualGuide);
  add('Channels', it.channels.map(channelName).join(', '));
  add('Approach', it.approach !== 'organic' ? it.approachLabel : '');
  add('Project', it.project);
  add('Copy due', it.copyDueOn ? longDay(it.copyDueOn) : '');
  add('Design due', it.designDueOn ? longDay(it.designDueOn) : '');
  add('Budget', it.budget != null ? `${baht(it.budget)}${it.budgetNote ? ` · ${it.budgetNote}` : ''}` : '');
  if (it.status === 'changes_asked') add('Changes asked', it.decisionNote);
  return rows;
}

/** A file's size the way people say it: "820 KB", "2.4 MB". */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/**
 * How a card lays out its files (owner, 2026-12-31: "every file we uploaded need to show in the
 * pipeline board so it will be visual"). The first photo is the cover; the other photos are a strip of
 * small pictures, and when they do not all fit the last place says "+N"; every other file is a chip
 * with its type and name, "+N files" after the room runs out. `order` is the viewer's next / previous:
 * every file of the item, the cover first. `at` gives where in `order` a picture or chip opens.
 */
export function cardMedia(files: CardFile[] | undefined, room: { thumbs: number; chips: number } = { thumbs: 4, chips: 2 }) {
  const all = files ?? [];
  const images = all.filter((f) => f.kind === 'image');
  const others = all.filter((f) => f.kind !== 'image');
  const order = [...images, ...others];
  const rest = images.slice(1);
  const thumbs = rest.length > room.thumbs ? rest.slice(0, Math.max(room.thumbs - 1, 0)) : rest;
  const chips = others.length > room.chips ? others.slice(0, Math.max(room.chips - 1, 0)) : others;
  return {
    cover: images[0] ?? null,
    thumbs,
    /** Photos the strip has no room for: its last place says "+N" and opens the first of them. */
    moreImages: rest.length - thumbs.length,
    chips,
    moreFiles: others.length - chips.length,
    order,
    at: (f: CardFile) => order.indexOf(f),
    /** Where the "+N" place opens: the first photo not drawn. */
    moreImagesAt: 1 + thumbs.length,
    moreFilesAt: images.length + chips.length,
  };
}

/** What a visual guideline should say: shown in the empty box so nobody starts from nothing. */
export const GUIDE_HINT = 'Size and format (e.g. 1080×1350 feed, 1080×1920 story)\nMood and style\nColours and fonts (brand kit)\nMust show: logo, price, project photo, QR / contact\nDon\'ts';

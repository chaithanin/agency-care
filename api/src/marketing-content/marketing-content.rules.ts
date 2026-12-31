/**
 * Marketing Content Planner (owner, 2026-12-30). Pure rules: the service reads and writes, these decide.
 *
 *   "marketing plan design and copy schedule automatically planner timeliness with approval request
 *    and we need to add photos and content and we can also add visual guide lines what needs to be and
 *    graphic and copy need to prepare on time. Waiting for approval. With reminder and automation
 *    repeated plan and mark per categories of marketing type or approach. Plus if there is any budget
 *    involved show it ... Including report that each person show under his duties."
 *
 * Owner's choices (30 Dec 2026):
 *  - one approver, picked on each item, one step (a manager, an admin or the super admin);
 *  - the planner is open to marketing staff and managers (the other Marketing pages stay super-admin only);
 *  - two new tables: the items and the repeat plans.
 *
 * Every day and time is Bangkok's: the team works in Pattaya.
 */
import { can, type RoleHolder } from '../common/role-access';
import { bangkok, bangkokStart } from '../social-center/social-plan.rules';

// ── who ──────────────────────────────────────────────────────────────────────────────────────────

/** Who opens the planner (owner, 2026-12-30: marketing + managers). The server's RolesGuard also lets in the MARKETING department. */
export const CONTENT_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;
/** Who may be picked as an approver: "a manager or you" (owner, 2026-12-30). */
export const APPROVER_ROLES = ['manager', 'admin', 'super_admin'] as const;
/** Who may move or cancel anybody's item, as well as the people on it. */
export const LEAD_ROLES = ['manager', 'admin', 'super_admin'] as const;

export interface Actor extends RoleHolder { id: string }

export const isLead = (a: Actor) => can(a, LEAD_ROLES);

/** The department whose staff are the marketing team whatever their role (auth/guards.ts DEPARTMENT_GRANTS). */
export const MARKETING_DEPARTMENT = 'MARKETING';

/**
 * Who may open an item, its files and its chat: the planner's people (by role, or by being in the
 * Marketing department), and whoever is on the item - its writer, designer, approver and maker.
 */
export function mayWorkOnContent(
  a: Actor, item: { ownerId: string; designerId: string | null; approverId: string | null; createdById: string }, inMarketingDepartment = false,
): boolean {
  if (!a.id) return false;
  return can(a, CONTENT_ROLES) || inMarketingDepartment || [item.ownerId, item.designerId, item.approverId, item.createdById].includes(a.id);
}
export const isSuperAdmin = (a: Actor) => can(a, ['super_admin']);

// ── what ─────────────────────────────────────────────────────────────────────────────────────────

export const STATUSES = ['draft', 'copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved', 'published', 'cancelled'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  draft: 'Draft',
  copy_ready: 'Copy ready',
  design_ready: 'Design ready',
  waiting_approval: 'Waiting for approval',
  changes_asked: 'Changes asked',
  approved: 'Approved',
  published: 'Published',
  cancelled: 'Cancelled',
};
export const isStatus = (v: unknown): v is Status => (STATUSES as readonly unknown[]).includes(v);
/** Still to be done: on the board, in the duties and the reminders. */
export const OPEN: readonly Status[] = ['draft', 'copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved'];

export const APPROACHES = ['organic', 'paid', 'influencer', 'offline', 'event'] as const;
export type Approach = (typeof APPROACHES)[number];
export const APPROACH_LABEL: Record<Approach, string> = {
  organic: 'Organic', paid: 'Paid / boosted', influencer: 'Influencer', offline: 'Print / offline', event: 'Event',
};

export const CHANNELS = ['facebook', 'instagram', 'tiktok', 'line', 'youtube', 'website', 'print', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = {
  facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', line: 'LINE', youtube: 'YouTube', website: 'Website', print: 'Print', other: 'Other',
};
/** A channel where the published piece has a link to paste. */
export const ONLINE: readonly Channel[] = ['facebook', 'instagram', 'tiktok', 'line', 'youtube', 'website'];

/** The MasterData category the planner reads its categories from, when somebody has set them up there. */
export const CATEGORY_MASTER = 'marketing_content_category';
/** The categories until the team sets its own in Master Data. */
export const DEFAULT_CATEGORIES: { code: string; name: string }[] = [
  { code: 'project', name: 'Project promotion' },
  { code: 'offer', name: 'Sales offer' },
  { code: 'agency', name: 'Agency news & recruitment' },
  { code: 'brand', name: 'Brand awareness' },
  { code: 'event', name: 'Event & party' },
  { code: 'seasonal', name: 'Festival & seasonal' },
  { code: 'testimonial', name: 'Customer review' },
  { code: 'education', name: 'Tips & education' },
  { code: 'behind', name: 'Behind the scenes' },
];

// ── days ─────────────────────────────────────────────────────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
/** A Bangkok day `n` days after another. */
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A `@db.Date` column as its YYYY-MM-DD (Prisma reads it as midnight UTC). */
export const dayOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
/** YYYY-MM-DD → the value a `@db.Date` column takes. */
export const dateColumn = (day: string) => new Date(`${day}T00:00:00Z`);
/** The Bangkok day a publish moment falls on. */
export const publishDay = (at: Date | null | undefined) => (at ? bangkok(at).day : null);
/** Monday of the Bangkok week a day is in. */
export function weekStart(day: string): string {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((wd + 6) % 7));
}

/**
 * A publish time as typed: "2026-12-31T10:00" is Bangkok's wall clock; a full ISO moment with a zone is
 * taken as it is. Empty is "no date yet".
 */
export function publishMoment(v: unknown): { at: Date | null; problem: string | null } {
  if (v === null || v === undefined || v === '') return { at: null, problem: null };
  if (typeof v !== 'string') return { at: null, problem: 'The publish time is not a date' };
  const s = v.trim();
  // a phone's picker may add seconds ("…T10:00:00" or "…T10:00:00.000"); they are dropped
  const local = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,3})?)?$/.exec(s);
  if (local) {
    if (!isDay(local[1])) return { at: null, problem: 'The publish day is not a real date' };
    return { at: new Date(`${local[1]}T${local[2]}:${local[3]}:00+07:00`), problem: null };
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s))) return { at: new Date(s), problem: null };
  return { at: null, problem: 'The publish time is not a date' };
}

// ── links ────────────────────────────────────────────────────────────────────────────────────────

const CANVA_HOSTS = ['www.canva.com', 'canva.com', 'canva.link'];

/**
 * A Canva design link, as pasted. Agency Care cannot reach Canva on its own (that needs a Canva
 * Connect app and each designer's sign-in), so it keeps the link and, for a design link, the address
 * Canva shows it at inside a page: that preview appears only when the design is shared as "Anyone
 * with the link can view". A short canva.link address is kept without a preview.
 */
export function canvaLink(raw: unknown): { url: string | null; embed: string | null; problem: string | null } {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return { url: null, embed: null, problem: null };
  let u: URL;
  try { u = new URL(s); } catch { return { url: null, embed: null, problem: 'The Canva link is not a link' }; }
  if (u.protocol !== 'https:') return { url: null, embed: null, problem: 'The Canva link must start with https://' };
  const host = u.hostname.toLowerCase();
  if (!CANVA_HOSTS.includes(host)) return { url: null, embed: null, problem: 'That is not a Canva link (canva.com)' };
  if (s.length > 600) return { url: null, embed: null, problem: 'The Canva link is too long' };
  if (host === 'canva.link') return { url: u.toString(), embed: null, problem: null };
  // /design/{id}/{shareKey}/(view|edit|watch) or /design/{id}/(view|edit|watch)
  const m = /^\/design\/([A-Za-z0-9_-]{6,40})(?:\/([A-Za-z0-9_-]{4,80}))?\/(view|edit|watch)\/?$/.exec(u.pathname);
  if (!m) return { url: null, embed: null, problem: 'Paste the link of a Canva design (canva.com/design/...)' };
  const embed = `https://www.canva.com/design/${m[1]}${m[2] ? `/${m[2]}` : ''}/view?embed`;
  return { url: `https://www.canva.com${u.pathname}${u.search}`, embed, problem: null };
}

/** The link to the published piece: https, any host (it may be on any of the channels). */
export function publishedLinkProblem(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return 'Paste the link to what was published';
  let u: URL;
  try { u = new URL(s); } catch { return 'That is not a link'; }
  if (u.protocol !== 'https:') return 'The link must start with https://';
  return s.length > 600 ? 'The link is too long' : null;
}

// ── money ────────────────────────────────────────────────────────────────────────────────────────

/** Baht as typed → satang. Empty is "no budget"; 0 is allowed (a free post that says so). */
export function budgetSatang(v: unknown): { satang: number | null; problem: string | null } {
  if (v === null || v === undefined || v === '') return { satang: null, problem: null };
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '').trim()) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < 0) return { satang: null, problem: 'The budget must be an amount in baht' };
  if (n > 100_000_000) return { satang: null, problem: 'The budget is more than 100 million baht' };
  return { satang: Math.round(n * 100), problem: null };
}

// ── an item as typed ─────────────────────────────────────────────────────────────────────────────

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const optText = (v: unknown, max: number) => text(v, max) || null;

export interface CleanItem {
  title: string; category: string; approach: Approach; channels: Channel[]; project: string | null;
  /** What kind of work it is (owner, 2026-12-31); null until someone picks one. */
  section: Section | null;
  publishAt: Date | null; copyDueOn: string | null; designDueOn: string | null;
  ownerId: string; designerId: string | null; approverId: string | null;
  copyText: string; hashtags: string | null; visualGuide: string; canvaUrl: string | null;
  budgetSatang: number | null; budgetNote: string | null; marketingBudgetId: string | null;
}

/** The current item's values, for an edit that sends only what changed. */
export type ItemValues = Partial<Omit<CleanItem, 'publishAt' | 'copyDueOn' | 'designDueOn'>> & {
  publishAt?: Date | null; copyDueOn?: string | null; designDueOn?: string | null;
};

/** The title an item gets when it is saved before anyone gave it one. */
export const UNTITLED = 'Untitled';
export const NOTHING_TYPED = 'Type a title, or anything about it, before saving';

/**
 * Everything typed into an item, checked. `cur` is the item being edited: a field not sent keeps its
 * value. Whether the people exist and may be picked is the database's question (the service asks).
 *
 * A draft saves part-filled (owner, 2026-12-31: "make item as save even if you dont fill full data"):
 * any one thing typed is enough. With no title it is called "Untitled"; with no category it has none
 * yet (''), and both are asked for before it goes for approval (missingFor). Only a form with nothing
 * at all in it is refused. What is typed must still be right: a date that is not a date, a category
 * not on the list, a writer who approves their own copy.
 */
export function cleanItem(raw: unknown, categories: string[], cur: ItemValues = {}): { value: CleanItem | null; problems: string[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(r, k);
  const p: string[] = [];
  let title = has('title') ? text(r.title, 160) : cur.title ?? '';
  const category = has('category') ? text(r.category, 60) : cur.category ?? '';
  // an old item keeps a category taken off the list since; a new value must be on it
  if (category && category !== cur.category && !categories.includes(category)) p.push('Choose one of the categories');
  const approachRaw = has('approach') ? r.approach : cur.approach ?? 'organic';
  const approach = (APPROACHES as readonly unknown[]).includes(approachRaw) ? (approachRaw as Approach) : null;
  if (!approach) p.push('Choose how it reaches people (organic, paid, influencer, print or event)');
  const chRaw = has('channels') ? r.channels : cur.channels ?? [];
  const channels = Array.isArray(chRaw) ? [...new Set(chRaw.filter((c): c is Channel => (CHANNELS as readonly unknown[]).includes(c)))] : [];
  if (!Array.isArray(chRaw) || channels.length !== new Set(chRaw).size) p.push('One of the channels is not on the list');
  const project = has('project') ? optText(r.project, 120) : cur.project ?? null;
  let section: Section | null = cur.section ?? null;
  if (has('section')) {
    const v = r.section;
    if (v === null || v === undefined || v === '') section = null;
    else if (isSection(v)) section = v;
    else p.push('Choose one of the types of work');
  }

  const pub = has('publishAt') ? publishMoment(r.publishAt) : { at: cur.publishAt ?? null, problem: null };
  if (pub.problem) p.push(pub.problem);
  const dueOf = (k: 'copyDueOn' | 'designDueOn', what: string): string | null => {
    if (!has(k)) return cur[k] ?? null;
    const v = r[k];
    if (v === null || v === undefined || v === '') return null;
    if (!isDay(v)) { p.push(`The ${what} due date is not a date`); return null; }
    return v;
  };
  const copyDueOn = dueOf('copyDueOn', 'copy');
  const designDueOn = dueOf('designDueOn', 'design');
  const pubDay = publishDay(pub.at);
  if (pubDay && copyDueOn && copyDueOn > pubDay) p.push('The copy is due after the publish day');
  if (pubDay && designDueOn && designDueOn > pubDay) p.push('The design is due after the publish day');

  const person = (k: 'ownerId' | 'designerId' | 'approverId') => (has(k) ? optText(r[k], 40) : cur[k] ?? null);
  const ownerId = person('ownerId') ?? '';
  if (!ownerId) p.push('Choose who writes it');
  const designerId = person('designerId');
  const approverId = person('approverId');
  if (approverId && approverId === ownerId) p.push('The approver cannot be the person who writes it');

  const copyText = has('copyText') ? text(r.copyText, 10_000) : cur.copyText ?? '';
  const hashtags = has('hashtags') ? optText(r.hashtags, 1_000) : cur.hashtags ?? null;
  const visualGuide = has('visualGuide') ? text(r.visualGuide, 4_000) : cur.visualGuide ?? '';
  let canvaUrl = cur.canvaUrl ?? null;
  if (has('canvaUrl')) {
    const c = canvaLink(r.canvaUrl);
    if (c.problem) p.push(c.problem);
    canvaUrl = c.url;
  }
  let budget = cur.budgetSatang ?? null;
  if (has('budget')) {
    const b = budgetSatang(r.budget);
    if (b.problem) p.push(b.problem);
    budget = b.satang;
  }
  const budgetNote = has('budgetNote') ? optText(r.budgetNote, 500) : cur.budgetNote ?? null;
  const marketingBudgetId = has('marketingBudgetId') ? optText(r.marketingBudgetId, 40) : cur.marketingBudgetId ?? null;

  if (!title) {
    // the writer and the approach are filled in for everyone, so they are not "something typed"
    const typed = !!category || !!section || channels.length > 0 || !!project || !!pub.at || !!copyDueOn || !!designDueOn || !!designerId || !!approverId
      || !!copyText || !!hashtags || !!visualGuide || !!canvaUrl || budget != null || !!budgetNote || !!marketingBudgetId;
    if (typed) title = UNTITLED;
    else p.push(NOTHING_TYPED);
  }
  if (p.length) return { value: null, problems: p };
  return {
    value: {
      title, category, approach: approach!, channels, project, section, publishAt: pub.at, copyDueOn, designDueOn,
      ownerId, designerId, approverId, copyText, hashtags, visualGuide, canvaUrl,
      budgetSatang: budget, budgetNote, marketingBudgetId,
    },
    problems: [],
  };
}

// ── moving an item along ─────────────────────────────────────────────────────────────────────────

export const ACTIONS = ['copy_ready', 'design_ready', 'submit', 'approve', 'ask_changes', 'publish', 'cancel', 'reopen'] as const;
export type Action = (typeof ACTIONS)[number];
export const isAction = (v: unknown): v is Action => (ACTIONS as readonly unknown[]).includes(v);

export interface ItemState {
  status: string; ownerId: string; designerId: string | null; approverId: string | null; createdById: string;
  copyText: string; canvaUrl: string | null; channels: string[];
  /** A draft may be saved without them (cleanItem); the approver is never sent one without them. */
  title: string; category: string;
  /** Its type of work: which steps it has (flowOf). Empty: every step, as before types existed. */
  section?: string | null;
}

/**
 * Where each action may be pressed from, by the item's steps. With every step (no type, or a post) it is
 * the planner as it was: draft → copy ready → design ready → waiting approval → approved → published.
 * A type without a design step goes from copy ready straight on; one without approval is done
 * ("published") from the status its last step leaves it in. A decision already asked for can still be
 * made, and an approved item still published, whatever its type became since.
 */
export function fromOf(action: Action, f: Flow): readonly Status[] {
  switch (action) {
    case 'copy_ready': return flowHas(f, 'write_copy') ? ['draft', 'changes_asked'] : [];
    case 'design_ready': return flowHas(f, 'design') ? [flowHas(f, 'write_copy') ? 'copy_ready' : 'draft', 'changes_asked'] : [];
    case 'submit': return flowHas(f, 'approve') ? [readyStatus(f), 'changes_asked'] : [];
    case 'approve':
    case 'ask_changes': return ['waiting_approval'];
    case 'publish': return flowHas(f, 'approve') ? ['approved'] : ['approved', readyStatus(f)];
    case 'cancel': return ['draft', 'copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved'];
    case 'reopen': return ['cancelled'];
  }
}
const TO: Record<Action, Status> = {
  copy_ready: 'copy_ready', design_ready: 'design_ready', submit: 'waiting_approval', approve: 'approved',
  ask_changes: 'changes_asked', publish: 'published', cancel: 'cancelled', reopen: 'draft',
};
const VERB: Record<Action, string> = {
  copy_ready: 'marked copy ready', design_ready: 'marked design ready', submit: 'sent for approval', approve: 'approved',
  ask_changes: 'sent back for changes', publish: 'marked published', cancel: 'cancelled', reopen: 'reopened',
};

/**
 * Whether this person may do this kind of thing to this item at all, whatever is still missing:
 *
 *   copy ready, design ready, send, published   the writer, the designer, whoever made it, or a lead
 *   approve / ask for changes                   the item's approver only, or the super admin when they
 *                                               are away - never its writer
 *   cancel, reopen                              the writer, whoever made it, or a lead
 */
export function mayAct(action: Action, item: ItemState, actor: Actor): string | null {
  const onIt = [item.ownerId, item.designerId, item.createdById].includes(actor.id);
  switch (action) {
    case 'approve':
    case 'ask_changes':
      if (actor.id === item.ownerId) return 'The person who writes it cannot decide it';
      return actor.id === item.approverId || isSuperAdmin(actor) ? null : 'Only the approver picked for this item can decide it';
    case 'cancel':
    case 'reopen':
      return [item.ownerId, item.createdById].includes(actor.id) || isLead(actor) ? null : 'Only its writer, whoever made it, or a manager can do that';
    default:
      return onIt || isLead(actor) ? null : 'Only the people on this item, or a manager, can move it';
  }
}

/** What the item still lacks for an action: the copy, a design, an approver, a note, a link. */
export function missingFor(action: Action, item: ItemState, opts: { files?: number; note?: string | null; url?: string | null } = {}): string | null {
  const f = flowOf(item.section);
  const design = !!item.canvaUrl || (opts.files ?? 0) > 0;
  const copy = !!item.copyText.trim() || !flowHas(f, 'write_copy');
  const writeFirst = `${f.labels.write_copy} first`;
  const designFirst = 'Paste the Canva link or add the design file first';
  const designed = design || !flowHas(f, 'design');
  switch (action) {
    case 'copy_ready': return copy ? null : writeFirst;
    case 'design_ready': return !copy ? writeFirst : design ? null : designFirst;
    case 'submit':
      if (!item.title.trim() || item.title === UNTITLED) return 'Give it a title first';
      if (!item.category && f.needsCategory) return 'Choose a category first';
      if (!item.approverId) return 'Choose who approves it first';
      return !copy ? writeFirst : designed ? null : designFirst;
    case 'ask_changes': return (opts.note ?? '').trim() ? null : 'Say what needs to change';
    case 'publish': return item.channels.some((c) => (ONLINE as readonly string[]).includes(c)) ? publishedLinkProblem(opts.url) : null;
    default: return null;
  }
}

/** The actions open from this status. */
export const actionsFrom = (status: string, section?: string | null): Action[] => {
  const f = flowOf(section);
  return ACTIONS.filter((a) => (fromOf(a, f) as readonly string[]).includes(status));
};

/**
 * Whether this person may do this to this item now, and what it becomes. `files` is how many photos
 * and files the item has; `note` and `url` are what came with the action.
 */
export function decide(
  action: Action, item: ItemState, actor: Actor, opts: { files?: number; note?: string | null; url?: string | null } = {},
): { to: Status } | { refused: string } {
  const status = item.status as Status;
  if (!(fromOf(action, flowOf(item.section)) as readonly string[]).includes(status)) {
    return { refused: `An item that is ${STATUS_LABEL[status] ?? status} cannot be ${VERB[action]}` };
  }
  const who = mayAct(action, item, actor);
  if (who) return { refused: who };
  const missing = missingFor(action, item, opts);
  if (missing) return { refused: missing };
  return { to: TO[action] };
}

/**
 * The buttons a person sees on an item: the actions open from its status that they may take, each
 * with what is still missing (shown as the reason it cannot be pressed yet). The note and the link
 * are asked when the button is pressed, so they are not counted as missing here.
 */
export function available(item: ItemState, actor: Actor, files: number): { action: Action; missing: string | null }[] {
  return actionsFrom(item.status, item.section)
    .filter((a) => !mayAct(a, item, actor))
    .map((a) => ({ action: a, missing: a === 'ask_changes' || a === 'publish' ? null : missingFor(a, item, { files }) }));
}

/** What an action writes besides the status. `version` goes up when changes are asked, so the next decision is a new one. */
export function afterAction(action: Action, item: { version: number }, actorId: string, opts: { note?: string | null; url?: string | null }, now: Date) {
  const note = (opts.note ?? '').trim().slice(0, 1_000) || null;
  switch (action) {
    case 'submit': return { submittedAt: now };
    case 'approve': return { decidedAt: now, decidedById: actorId, decisionNote: note };
    case 'ask_changes': return { decidedAt: now, decidedById: actorId, decisionNote: note, version: item.version + 1 };
    case 'publish': {
      const url = (opts.url ?? '').trim();
      return { publishedAt: now, publishedUrl: url ? url.slice(0, 600) : null };
    }
    case 'reopen': return { submittedAt: null, decidedAt: null, decidedById: null, decisionNote: null, publishedAt: null, publishedUrl: null };
    default: return {};
  }
}

// ── editing ──────────────────────────────────────────────────────────────────────────────────────

/** The fields that ARE the content: changing them after approval means it must be approved again. */
export const CONTENT_FIELDS = ['copyText', 'hashtags', 'visualGuide', 'canvaUrl'] as const;
/** What may still change on a published item: what it really cost. */
const AFTER_PUBLISHED = ['budget', 'budgetNote', 'marketingBudgetId'];

/**
 * What an edit does, by the item's status and which fields it changes:
 *   cancelled          nothing changes: reopen it first
 *   published          only the budget (what it really cost)
 *   waiting approval   not the content: the approver decides first; dates, people and budget may change
 *   approved           a content change takes it back to Design ready, to be approved again
 */
export function editEffect(status: string, changed: string[]): { refused: string } | { to: Status | null; reapprove: boolean } {
  const content = changed.some((f) => (CONTENT_FIELDS as readonly string[]).includes(f));
  if (status === 'cancelled') return { refused: 'This item is cancelled. Reopen it first' };
  if (status === 'published') {
    return changed.every((f) => AFTER_PUBLISHED.includes(f)) ? { to: null, reapprove: false } : { refused: 'Published content is kept as it went out. Only its budget can change' };
  }
  if (status === 'waiting_approval' && content) return { refused: 'It is waiting for approval. The approver approves it or asks for changes first' };
  if (status === 'approved' && content) return { to: 'design_ready', reapprove: true };
  return { to: null, reapprove: false };
}

// ── duties ───────────────────────────────────────────────────────────────────────────────────────

export const DUTIES = ['write_copy', 'design', 'send_for_approval', 'fix_changes', 'approve', 'publish'] as const;
export type DutyKind = (typeof DUTIES)[number];
export const DUTY_LABEL: Record<DutyKind, string> = {
  write_copy: 'Write the copy', design: 'Make the design', send_for_approval: 'Send for approval',
  fix_changes: 'Make the changes asked', approve: 'Approve or ask for changes', publish: 'Publish it',
};

// ── types of work (owner, 2026-12-31) ────────────────────────────────────────────────────────────
//
//   "every one need to be able to add for him plans" · "Any work, with a type": Post, Design, Video,
//   SEO blog, Website, Email, Ads, Report, Admin - each with a short step list, approval kept where it
//   makes sense. The type is the item's `section` (approved that day), the same codes the reports and
//   the role slots use.

export const SECTIONS = ['post', 'design', 'video', 'seo_blog', 'seo', 'website', 'email', 'ads', 'report', 'admin'] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  post: 'Post', design: 'Design', video: 'Video', seo_blog: 'SEO blog', seo: 'SEO', website: 'Website',
  email: 'Email', ads: 'Ads', report: 'Report', admin: 'Admin',
};
export const isSection = (v: unknown): v is Section => (SECTIONS as readonly unknown[]).includes(v);

/** The steps of an item, in order, and what each is called for its type. */
export interface Flow { section: Section | null; steps: readonly DutyKind[]; labels: Record<DutyKind, string>; needsCategory: boolean }

const EVERY_STEP: readonly DutyKind[] = ['write_copy', 'design', 'send_for_approval', 'approve', 'publish'];
const FLOW_STEPS: Record<Section, readonly DutyKind[]> = {
  post: EVERY_STEP, design: EVERY_STEP, video: EVERY_STEP, seo_blog: EVERY_STEP, website: EVERY_STEP, email: EVERY_STEP, ads: EVERY_STEP,
  // SEO work is changes to our own site: written down, then made live; nobody signs it off
  seo: ['write_copy', 'publish'],
  // a report has no design, and a manager checks it before it is shared
  report: ['write_copy', 'send_for_approval', 'approve', 'publish'],
  // admin work is one step: done
  admin: ['publish'],
};
const FLOW_LABELS: Record<Section, Partial<Record<DutyKind, string>>> = {
  post: {},
  design: { write_copy: 'Write the brief', design: 'Make the design', publish: 'Hand it over' },
  video: { write_copy: 'Write the script', design: 'Shoot and edit the video', publish: 'Publish the video' },
  seo_blog: { write_copy: 'Write the article', design: 'Add the pictures', publish: 'Publish it on the website' },
  seo: { write_copy: 'Write down the changes', publish: 'Make the changes live' },
  website: { write_copy: 'Write the page text', design: 'Make the page design', publish: 'Put it live' },
  email: { write_copy: 'Write the e-mail', design: 'Make the e-mail layout', publish: 'Send the e-mail' },
  ads: { write_copy: 'Write the ad text', design: 'Make the ad visual', publish: 'Start the ad' },
  report: { write_copy: 'Gather the figures', send_for_approval: 'Send it for checking', approve: 'Check the report', publish: 'Share the report' },
  admin: { publish: 'Mark it done' },
};
/** Content categories (Project promotion, Sales offer...) are asked for content; not for SEO, reports and admin. */
const NO_CATEGORY_NEEDED: readonly Section[] = ['seo', 'report', 'admin'];

export function flowOf(section: unknown): Flow {
  const s = isSection(section) ? section : null;
  return {
    section: s,
    steps: s ? FLOW_STEPS[s] : EVERY_STEP,
    labels: { ...DUTY_LABEL, ...(s ? FLOW_LABELS[s] : {}) },
    needsCategory: !s || !NO_CATEGORY_NEEDED.includes(s),
  };
}
export const flowHas = (f: Flow, k: DutyKind) => f.steps.includes(k);
/** The status an item waits in once its own steps are done: for its approval, or (with none) to be done. */
export const readyStatus = (f: Flow): Status => (flowHas(f, 'design') ? 'design_ready' : flowHas(f, 'write_copy') ? 'copy_ready' : 'draft');

// ── a finished step, and its delay reason (owner, 2026-12-31: "Required before it moves on") ─────

const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000);

/**
 * The step an action finishes, whose it was, when it was due and how many days late it is today. An
 * action out of "Changes asked" finishes the changes; cancelling and reopening finish nothing.
 */
export function stepDone(action: Action, it: DutyItem, today: string): { step: DutyKind; userId: string; due: string | null; daysLate: number } | null {
  const designer = it.designerId ?? it.ownerId;
  let step: DutyKind;
  let userId: string | null;
  if (it.status === 'changes_asked' && (action === 'copy_ready' || action === 'design_ready' || action === 'submit' || action === 'publish')) {
    step = 'fix_changes'; userId = action === 'design_ready' ? designer : it.ownerId;
  } else {
    switch (action) {
      case 'copy_ready': step = 'write_copy'; userId = it.ownerId; break;
      case 'design_ready': step = 'design'; userId = designer; break;
      case 'submit': step = 'send_for_approval'; userId = it.ownerId; break;
      case 'approve': case 'ask_changes': step = 'approve'; userId = it.approverId; break;
      case 'publish': step = 'publish'; userId = it.ownerId; break;
      default: return null;
    }
  }
  if (!userId) return null;
  const due = dueFor(step, it);
  return { step, userId, due, daysLate: due && today > due ? daysBetween(today, due) : 0 };
}

export const MIN_DELAY_REASON = 3;
/** A late step moves on only with a reason (the steps table's CHECK says the same). */
export function delayProblem(done: { daysLate: number; due: string | null } | null, reason: unknown): string | null {
  if (!done || done.daysLate <= 0) return null;
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (r.length >= MIN_DELAY_REASON) return null;
  return `It is ${done.daysLate} day${done.daysLate === 1 ? '' : 's'} late (due ${done.due}). Say why it is late before it moves on`;
}

export interface DutyItem {
  id: string; title: string; status: string; ownerId: string; designerId: string | null; approverId: string | null;
  publishAt: Date | null; copyDueOn: Date | null; designDueOn: Date | null;
  /** Its type of work (flowOf); empty: every step. */
  section?: string | null;
}
export interface Duty { itemId: string; title: string; status: string; kind: DutyKind; label: string; due: string | null; overdue: boolean; today: boolean }

/**
 * When a step is due: the copy by its copy day, the design by its design day (each the publish day when
 * not set), sending for approval by the design day (the publish day for a type with no design), the rest
 * by the publish day. The duties and a finished step's lateness both read it, so they always agree.
 */
export function dueFor(kind: DutyKind, it: DutyItem): string | null {
  const pub = publishDay(it.publishAt);
  switch (kind) {
    case 'write_copy': return dayOf(it.copyDueOn) ?? pub;
    case 'design': return dayOf(it.designDueOn) ?? pub;
    case 'send_for_approval': return flowHas(flowOf(it.section), 'design') ? dayOf(it.designDueOn) ?? pub : pub;
    default: return pub;
  }
}

/** One person's duties on one item (a person can hold two: write it and design it). */
export function dutiesOn(userId: string, it: DutyItem): { kind: DutyKind; due: string | null }[] {
  const f = flowOf(it.section);
  const write = flowHas(f, 'write_copy');
  const design = flowHas(f, 'design');
  const designer = it.designerId ?? it.ownerId; // no designer: the writer makes it too
  const out: { kind: DutyKind; due: string | null }[] = [];
  const push = (kind: DutyKind) => out.push({ kind, due: dueFor(kind, it) });
  // the item's last own step is done: it goes for approval, or (a type with none) it is done
  const ready = () => { if (it.ownerId === userId) push(flowHas(f, 'approve') ? 'send_for_approval' : 'publish'); };
  switch (it.status) {
    case 'draft':
      if (write && it.ownerId === userId) push('write_copy');
      if (design && designer === userId) push('design');
      if (!write && !design) ready();
      break;
    case 'copy_ready':
      if (!design) ready();
      else if (designer === userId) push('design');
      break;
    case 'design_ready':
      ready();
      break;
    case 'changes_asked':
      if (it.ownerId === userId || designer === userId) push('fix_changes');
      break;
    case 'waiting_approval':
      if (it.approverId === userId) push('approve');
      break;
    case 'approved':
      if (it.ownerId === userId) push('publish');
      break;
  }
  return out;
}

/** Everything waiting on this person, overdue first, then by due day; undated last. */
export function dutiesOf(userId: string, items: DutyItem[], today: string): Duty[] {
  const out: Duty[] = [];
  for (const it of items) {
    for (const d of dutiesOn(userId, it)) {
      out.push({ itemId: it.id, title: it.title, status: it.status, kind: d.kind, label: flowOf(it.section).labels[d.kind], due: d.due, overdue: !!d.due && d.due < today, today: d.due === today });
    }
  }
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title));
}

// ── the team report ──────────────────────────────────────────────────────────────────────────────

export interface ReportItem extends DutyItem { publishedAt: Date | null; decidedAt: Date | null; decidedById: string | null }

/**
 * Each person's line: what is waiting on them (today, overdue, all), and in the period what they
 * published (as writer or designer), how much of it went out on or before its publish day, and what
 * they decided as approver.
 */
export function personLine(userId: string, items: ReportItem[], today: string, from: string, to: string) {
  const duties = dutiesOf(userId, items, today);
  const inRange = (d: Date | null) => { const day = d ? bangkok(d).day : null; return !!day && day >= from && day <= to; };
  const mine = items.filter((it) => it.ownerId === userId || (it.designerId ?? it.ownerId) === userId);
  const published = mine.filter((it) => it.status === 'published' && inRange(it.publishedAt));
  const onTime = published.filter((it) => { const due = publishDay(it.publishAt); return !due || bangkok(it.publishedAt!).day <= due; });
  const decided = items.filter((it) => it.decidedById === userId && inRange(it.decidedAt));
  return {
    today: duties.filter((d) => d.today).length,
    overdue: duties.filter((d) => d.overdue).length,
    open: duties.length,
    published: published.length,
    onTime: onTime.length,
    decided: decided.length,
    duties,
  };
}

// ── reminders ────────────────────────────────────────────────────────────────────────────────────

export type ReminderKind = 'copy_tomorrow' | 'copy_today' | 'design_tomorrow' | 'design_today' | 'approval_waiting' | 'publish_today';

export interface ReminderItem extends DutyItem { submittedAt: Date | null; remindersSent: string[] }

/**
 * The reminders an item is due on the morning run, each to one person, each once (its key goes into
 * `remindersSent`). Copy and design: the day before and on the day. Approval: once a day after it has
 * waited 24 hours. Publishing: on the day.
 */
export function remindersFor(it: ReminderItem, now: number): { kind: ReminderKind; userId: string; key: string }[] {
  const today = bangkok(now).day;
  const tomorrow = addDays(today, 1);
  const out: { kind: ReminderKind; userId: string; key: string }[] = [];
  const add = (kind: ReminderKind, userId: string | null) => {
    const key = `${kind}:${today}`;
    if (userId && !it.remindersSent.includes(key)) out.push({ kind, userId, key });
  };
  const copyDue = dayOf(it.copyDueOn);
  const designDue = dayOf(it.designDueOn);
  const f = flowOf(it.section);
  const copyPending = flowHas(f, 'write_copy') && ['draft', 'changes_asked'].includes(it.status);
  const designPending = flowHas(f, 'design') && ['draft', 'copy_ready', 'changes_asked'].includes(it.status);
  if (copyPending && copyDue === tomorrow) add('copy_tomorrow', it.ownerId);
  if (copyPending && copyDue === today) add('copy_today', it.ownerId);
  if (designPending && designDue === tomorrow) add('design_tomorrow', it.designerId ?? it.ownerId);
  if (designPending && designDue === today) add('design_today', it.designerId ?? it.ownerId);
  if (it.status === 'waiting_approval' && it.submittedAt && now - it.submittedAt.getTime() >= 24 * 3_600_000) add('approval_waiting', it.approverId);
  const goesOut = it.status === 'approved' || (!flowHas(f, 'approve') && it.status === readyStatus(f));
  if (goesOut && publishDay(it.publishAt) === today) add('publish_today', it.ownerId);
  return out;
}

export const REMINDER_TEXT: Record<ReminderKind, (title: string) => { title: string; body: string }> = {
  copy_tomorrow: (t) => ({ title: 'Copy due tomorrow', body: t }),
  copy_today: (t) => ({ title: 'Copy due today', body: t }),
  design_tomorrow: (t) => ({ title: 'Design due tomorrow', body: t }),
  design_today: (t) => ({ title: 'Design due today', body: t }),
  approval_waiting: (t) => ({ title: 'Still waiting for your approval', body: t }),
  publish_today: (t) => ({ title: 'Goes out today', body: `${t} is approved and due to be published today` }),
};

// ── repeat plans ─────────────────────────────────────────────────────────────────────────────────

/** How far ahead a plan makes its items. */
export const PLAN_HORIZON_DAYS = 21;
export const REPEATS = ['weekly', 'monthly'] as const;
export type Repeat = (typeof REPEATS)[number];

export interface PlanShape {
  repeat: string; weekdays: number[]; monthDay: number | null; startsOn: string; endsOn: string | null; active: boolean;
}

export interface CleanPlan {
  title: string; category: string; approach: Approach; channels: Channel[]; project: string | null; section: Section | null;
  ownerId: string; designerId: string | null; approverId: string | null; copyText: string; visualGuide: string; budgetSatang: number | null;
  repeat: Repeat; weekdays: number[]; monthDay: number | null; time: string; copyLeadDays: number; designLeadDays: number;
  startsOn: string; endsOn: string | null; active: boolean;
}

export function cleanPlan(raw: unknown, categories: string[], cur: Partial<CleanPlan> = {}): { value: CleanPlan | null; problems: string[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(r, k);
  const pick = <T>(k: keyof CleanPlan, fallback: T): unknown => (has(k as string) ? r[k as string] : cur[k] ?? fallback);
  // the item's own fields, checked by the item's rules (with no dates: a plan has none of its own)
  const base = cleanItem({
    title: pick('title', ''), category: pick('category', ''), approach: pick('approach', 'organic'), channels: pick('channels', []),
    project: pick('project', null), section: pick('section', null), ownerId: pick('ownerId', ''), designerId: pick('designerId', null), approverId: pick('approverId', null),
    copyText: pick('copyText', ''), visualGuide: pick('visualGuide', ''),
    budget: has('budget') ? r.budget : cur.budgetSatang == null ? null : cur.budgetSatang / 100,
  }, categories);
  const p = [...base.problems.filter((x) => x !== NOTHING_TYPED)];
  // a plan makes items again and again: unlike a draft, it needs its title and its category
  if (!text(pick('title', ''), 160)) p.push('Give it a title');
  if (!text(pick('category', ''), 60) && flowOf(pick('section', null)).needsCategory) p.push('Choose a category');
  const repeat = pick('repeat', '') as string;
  if (!(REPEATS as readonly string[]).includes(repeat)) p.push('Choose weekly or monthly');
  const wdRaw = pick('weekdays', []);
  const weekdays = Array.isArray(wdRaw) ? [...new Set(wdRaw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b) : [];
  const mdRaw = pick('monthDay', null);
  const monthDay = mdRaw === null || mdRaw === '' || mdRaw === undefined ? null : Number(mdRaw);
  if (repeat === 'weekly' && !weekdays.length) p.push('Choose at least one day of the week');
  if (repeat === 'monthly' && !(monthDay !== null && Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 31)) p.push('Choose a day of the month (1-31)');
  const time = pick('time', '') as string;
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) p.push('Choose the publish time (HH:MM)');
  const lead = (k: 'copyLeadDays' | 'designLeadDays', fallback: number, what: string) => {
    const n = Number(pick(k, fallback));
    if (!Number.isInteger(n) || n < 0 || n > 30) { p.push(`The ${what} must be due 0 to 30 days before`); return fallback; }
    return n;
  };
  const copyLeadDays = lead('copyLeadDays', 3, 'copy');
  const designLeadDays = lead('designLeadDays', 2, 'design');
  const startsOn = pick('startsOn', '') as string;
  if (!isDay(startsOn)) p.push('Choose the day it starts');
  const endsRaw = pick('endsOn', null);
  const endsOn = endsRaw === null || endsRaw === '' || endsRaw === undefined ? null : String(endsRaw);
  if (endsOn !== null && !isDay(endsOn)) p.push('The end day is not a date');
  else if (endsOn && isDay(startsOn) && endsOn < startsOn) p.push('It ends before it starts');
  const activeRaw = pick('active', true);
  const active = typeof activeRaw === 'boolean' ? activeRaw : true;
  if (p.length || !base.value) return { value: null, problems: p };
  const b = base.value;
  return {
    value: {
      title: b.title, category: b.category, approach: b.approach, channels: b.channels, project: b.project, section: b.section,
      ownerId: b.ownerId, designerId: b.designerId, approverId: b.approverId, copyText: b.copyText, visualGuide: b.visualGuide, budgetSatang: b.budgetSatang,
      repeat: repeat as Repeat, weekdays: repeat === 'weekly' ? weekdays : [], monthDay: repeat === 'monthly' ? monthDay : null, time,
      copyLeadDays, designLeadDays, startsOn, endsOn, active,
    },
    problems: [],
  };
}

const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/** The publish days of a plan between two days, both included, in order. At most 400. */
export function planDays(plan: PlanShape, from: string, to: string): string[] {
  if (!plan.active || !isDay(from) || !isDay(to)) return [];
  const start = from > plan.startsOn ? from : plan.startsOn;
  const end = plan.endsOn && plan.endsOn < to ? plan.endsOn : to;
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 400; d = addDays(d, 1)) {
    const t = new Date(`${d}T00:00:00Z`);
    if (plan.repeat === 'weekly' && plan.weekdays.includes(t.getUTCDay())) out.push(d);
    if (plan.repeat === 'monthly' && plan.monthDay) {
      const last = daysInMonth(t.getUTCFullYear(), t.getUTCMonth());
      if (t.getUTCDate() === Math.min(plan.monthDay, last)) out.push(d);
    }
  }
  return out;
}

/**
 * Which days the next run makes: from the day after what is already made (never before today, never
 * before the plan starts) to three weeks ahead (never past its end). Null when nothing is due.
 */
export function planWindow(plan: PlanShape & { madeUntil: string | null }, today: string): { from: string; to: string } | null {
  if (!plan.active) return null;
  let from = plan.madeUntil ? addDays(plan.madeUntil, 1) : today;
  if (from < today) from = today;
  if (from < plan.startsOn) from = plan.startsOn;
  let to = addDays(today, PLAN_HORIZON_DAYS);
  if (plan.endsOn && plan.endsOn < to) to = plan.endsOn;
  return from <= to ? { from, to } : null;
}

const SHORT = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The item a plan makes for one of its days. */
export function itemOfPlan(plan: CleanPlan & { id: string }, day: string, today?: string) {
  // an item made today is never due before today: its first days would be born late, and remind at once
  const notBefore = (d: string) => (today && d < today ? today : d);
  const copyDue = notBefore(addDays(day, -plan.copyLeadDays));
  const designDue = notBefore(addDays(day, -plan.designLeadDays));
  return {
    title: `${plan.title} · ${SHORT(day)}`.slice(0, 160),
    category: plan.category, approach: plan.approach, channels: plan.channels, project: plan.project, section: plan.section,
    status: 'draft' as Status,
    publishAt: new Date(`${day}T${plan.time}:00+07:00`),
    copyDueOn: dateColumn(copyDue), designDueOn: dateColumn(designDue),
    ownerId: plan.ownerId, designerId: plan.designerId, approverId: plan.approverId,
    copyText: plan.copyText, visualGuide: plan.visualGuide, budgetSatang: plan.budgetSatang,
    planId: plan.id, planDay: day,
  };
}

/** A date range from the page: two YYYY-MM-DD, at most about a year, the end not before the start. */
export function rangeOf(from: unknown, to: unknown, now = Date.now()) {
  const today = bangkok(now).day;
  let f = isDay(from) ? from : weekStart(today);
  let t = isDay(to) ? to : addDays(weekStart(today), 6);
  if (t < f) [f, t] = [t, f];
  if (Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`) > 400 * 86_400_000) f = addDays(t, -400);
  return { from: f, to: t, start: bangkokStart(f), end: new Date(bangkokStart(t).getTime() + 86_400_000 - 1) };
}

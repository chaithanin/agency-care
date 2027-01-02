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

// ── an open position in a person's place (owner, 2027-01-02) ─────────────────────────────────────
//
//   "dont put all the task under freya put it under the responsibility role ... Show it under their
//    place. But yes she need to approve it." Their choice: "Read it as the position's". While a position
//   has nobody, its work is stored on the Marketing manager's id as before; the app reads those places
//   as the position's (marketing-team.rules.ts openPlaces). Where the rules need someone in that place,
//   the position stands there as "position:<its code>": never written to the database, never told or rung.

export const POSITION_REF = 'position:';
export const positionRef = (code: string) => `${POSITION_REF}${code}`;
export const isPositionRef = (id: string | null | undefined): id is string => typeof id === 'string' && id.startsWith(POSITION_REF);
export const codeOfRef = (ref: string) => ref.slice(POSITION_REF.length);

/** The places of an item an open position holds (its code, or null) and the Marketing manager now. */
export interface OpenPlaces { write: string | null; design: string | null; managerId: string | null }

/** The department whose staff are the marketing team whatever their role (auth/guards.ts DEPARTMENT_GRANTS). */
export const MARKETING_DEPARTMENT = 'MARKETING';

/**
 * Who may open an item, its files and its chat: the planner's people (by role, or by being in the
 * Marketing department), and whoever is on the item - its writer, designer, approver, maker and the
 * people tagged on it.
 */
export function mayWorkOnContent(
  a: Actor, item: { ownerId: string; designerId: string | null; approverId: string | null; createdById: string; taggedIds?: string[] | null },
  inMarketingDepartment = false,
): boolean {
  if (!a.id) return false;
  return can(a, CONTENT_ROLES) || inMarketingDepartment
    || [item.ownerId, item.designerId, item.approverId, item.createdById, ...(item.taggedIds ?? [])].includes(a.id);
}

/** How many people one item may have tagged on it besides its writer, designer and approver. */
export const MAX_TAGGED = 10;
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

// Email (owner, 2026-12-31: "Yes, add Email"): its own channel; a sent e-mail has no link to paste
export const CHANNELS = ['facebook', 'instagram', 'tiktok', 'line', 'youtube', 'website', 'email', 'print', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = {
  facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', line: 'LINE', youtube: 'YouTube', website: 'Website', email: 'Email', print: 'Print', other: 'Other',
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

/** At most this many links on one published card ("Stories – project pages · 11" has eleven). */
export const MAX_LINKS = 30;

/**
 * The links to what was published: https, any host (it may be on any of the channels). One card can
 * carry several (owner, 2027-01-01: one card per task per day, its person pasting the links when done),
 * one per line or split by spaces or commas; each once, in the order pasted.
 */
export function publishedLinks(raw: unknown): { links: string[]; problem: string | null } {
  const parts = (typeof raw === 'string' ? raw : '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  const links: string[] = [];
  for (const s of parts) {
    let u: URL;
    try { u = new URL(s); } catch { return { links: [], problem: parts.length > 1 ? `"${s.slice(0, 40)}" is not a link` : 'That is not a link' }; }
    if (u.protocol !== 'https:') return { links: [], problem: parts.length > 1 ? `Every link must start with https:// ("${s.slice(0, 40)}")` : 'The link must start with https://' };
    if (s.length > 600) return { links: [], problem: 'One of the links is too long' };
    if (!links.includes(s)) links.push(s);
  }
  if (links.length > MAX_LINKS) return { links: [], problem: `Paste at most ${MAX_LINKS} links` };
  return { links, problem: null };
}

/** What the published links lack, when the channel has links: at least one, each a real https link. */
export function publishedLinkProblem(raw: unknown): string | null {
  const r = publishedLinks(raw);
  if (r.problem) return r.problem;
  return r.links.length ? null : 'Paste the link to what was published';
}

// ── money ────────────────────────────────────────────────────────────────────────────────────────

/** Baht as typed → satang. Empty is "no budget"; 0 is allowed (a free post that says so). */
/** At most a week of work on one item: 7 × 24 hours, in minutes (the column's CHECK says the same). */
export const MAX_ESTIMATE_MINUTES = 10_080;

/**
 * How long the work on an item takes, all its steps, in whole minutes (owner, 2026-12-31: "Yes, add
 * the column"), so a person sees the hours of their day and week. Empty is "not said yet".
 */
export function estimateMinutes(v: unknown): { minutes: number | null; problem: string | null } {
  if (v === null || v === undefined || v === '') return { minutes: null, problem: null };
  if (typeof v !== 'number' || !Number.isInteger(v)) return { minutes: null, problem: 'How long is not a number of hours' };
  if (v < 0 || v > MAX_ESTIMATE_MINUTES) return { minutes: null, problem: 'How long is between 0 and 168 hours (one week)' };
  return { minutes: v, problem: null };
}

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
  /** Others on it (owner, 2026-12-31: "can tag few people on 1 plan"): never its writer, designer or approver. */
  taggedIds: string[];
  copyText: string; hashtags: string | null; visualGuide: string; canvaUrl: string | null;
  budgetSatang: number | null; budgetNote: string | null; marketingBudgetId: string | null;
  /** How long its work takes, in minutes (owner, 2026-12-31); null until someone says. */
  estimateMinutes: number | null;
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
  // the people tagged: each once, and not the writer, designer or approver, who are on it already
  let taggedIds = cur.taggedIds ?? [];
  if (has('taggedIds')) {
    const t = r.taggedIds ?? [];
    if (!Array.isArray(t)) p.push('The people tagged are not a list');
    else if (t.some((x) => typeof x !== 'string' || !x.trim() || x.length > 40)) p.push('One of the people tagged is not a person');
    taggedIds = Array.isArray(t) ? [...new Set(t.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))] : [];
  }
  taggedIds = taggedIds.filter((x) => x !== ownerId && x !== designerId && x !== approverId);
  if (taggedIds.length > MAX_TAGGED) p.push(`Tag at most ${MAX_TAGGED} people on one item`);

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
  let estimate = cur.estimateMinutes ?? null;
  if (has('estimateMinutes')) {
    const e = estimateMinutes(r.estimateMinutes);
    if (e.problem) p.push(e.problem);
    estimate = e.minutes;
  }

  if (!title) {
    // the writer and the approach are filled in for everyone, so they are not "something typed"
    const typed = !!category || !!section || channels.length > 0 || !!project || !!pub.at || !!copyDueOn || !!designDueOn || !!designerId || !!approverId
      || taggedIds.length > 0 || !!copyText || !!hashtags || !!visualGuide || !!canvaUrl || budget != null || !!budgetNote || !!marketingBudgetId
      || estimate != null;
    if (typed) title = UNTITLED;
    else p.push(NOTHING_TYPED);
  }
  if (p.length) return { value: null, problems: p };
  return {
    value: {
      title, category, approach: approach!, channels, project, section, publishAt: pub.at, copyDueOn, designDueOn,
      ownerId, designerId, approverId, taggedIds, copyText, hashtags, visualGuide, canvaUrl,
      budgetSatang: budget, budgetNote, marketingBudgetId, estimateMinutes: estimate,
    },
    problems: [],
  };
}

// ── moving an item along ─────────────────────────────────────────────────────────────────────────

export const ACTIONS = ['copy_ready', 'design_ready', 'submit', 'approve', 'ask_changes', 'publish', 'cancel', 'reopen', 'to_draft'] as const;
export type Action = (typeof ACTIONS)[number];
export const isAction = (v: unknown): v is Action => (ACTIONS as readonly unknown[]).includes(v);

export interface ItemState {
  status: string; ownerId: string; designerId: string | null; approverId: string | null; createdById: string;
  /** The people tagged on it (owner, 2026-12-31): they may move it along too. */
  taggedIds?: string[] | null;
  copyText: string; canvaUrl: string | null; channels: string[];
  /** A draft may be saved without them (cleanItem); the approver is never sent one without them. */
  title: string; category: string;
  /** Its type of work: which steps it has (flowOf). Empty: every step, as before types existed. */
  section?: string | null;
  /** The places an open position holds on it now (marketing-team.rules.ts openPlaces); none: every place is its person's. */
  open?: OpenPlaces | null;
}

/** Every stage before Published that a card may be taken back to Draft from (owner, 2026-12-31). */
const BEFORE_PUBLISHED: readonly Status[] = ['copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved'];

/**
 * Where each action may be pressed from, by the item's steps. With every step (no type, or a post) it is
 * the planner as it was: draft → copy ready → design ready → waiting approval → approved → published.
 * A type without a design step goes from copy ready straight on; one without approval is done
 * ("published") from the status its last step leaves it in. A decision already asked for can still be
 * made, and an approved item still published, whatever its type became since. Any stage before
 * Published may go back to Draft.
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
    case 'to_draft': return BEFORE_PUBLISHED;
  }
}
const TO: Record<Action, Status> = {
  copy_ready: 'copy_ready', design_ready: 'design_ready', submit: 'waiting_approval', approve: 'approved',
  ask_changes: 'changes_asked', publish: 'published', cancel: 'cancelled', reopen: 'draft', to_draft: 'draft',
};
const VERB: Record<Action, string> = {
  copy_ready: 'marked copy ready', design_ready: 'marked design ready', submit: 'sent for approval', approve: 'approved',
  ask_changes: 'sent back for changes', publish: 'marked published', cancel: 'cancelled', reopen: 'reopened', to_draft: 'moved back to Draft',
};

/**
 * Whether this person may do this kind of thing to this item at all, whatever is still missing:
 *
 *   copy ready, design ready, send, published   the writer, the designer, whoever made it, the people
 *                                               tagged on it, or a lead
 *   back to Draft                               anyone on it - writer, designer, approver, maker,
 *                                               tagged - or a lead (owner, 2026-12-31)
 *   approve / ask for changes                   the item's approver only, or the super admin when they
 *                                               are away - never its writer
 *   cancel, reopen                              the writer, whoever made it, or a lead
 *
 * An open position's work (owner, 2027-01-02: "Managers + Marketing manager"): managers and the
 * Marketing manager do its steps while nobody holds it, and she decides it. She is its writer on paper
 * only, so "never its writer" does not stop her; with an approver picked, that approver decides.
 */
export function mayAct(action: Action, item: ItemState, actor: Actor): string | null {
  const tagged = (item.taggedIds ?? []).includes(actor.id);
  const onIt = tagged || [item.ownerId, item.designerId, item.createdById].includes(actor.id);
  const held = item.open && (item.open.write || item.open.design) ? item.open : null;
  const isManagerHere = !!held?.managerId && actor.id === held.managerId;
  const forPosition = !!held && (isLead(actor) || isManagerHere);
  switch (action) {
    case 'approve':
    case 'ask_changes':
      if (actor.id === item.ownerId && !held?.write) return 'The person who writes it cannot decide it';
      // with no approver chosen, any manager decides it (owner, 2027-01-02: "Any manager approves it"),
      // and the Marketing manager decides an open position's work
      if (!item.approverId) return isLead(actor) || isManagerHere ? null : 'No approver is chosen for it: a manager decides it';
      return actor.id === item.approverId || isSuperAdmin(actor) ? null : 'Only the approver picked for this item can decide it';
    case 'cancel':
    case 'reopen':
      return [item.ownerId, item.createdById].includes(actor.id) || isLead(actor) || forPosition ? null : 'Only its writer, whoever made it, or a manager can do that';
    case 'to_draft':
      return onIt || actor.id === item.approverId || isLead(actor) || forPosition ? null : 'Only the people on this item, or a manager, can take it back to Draft';
    default:
      return onIt || isLead(actor) || forPosition ? null : 'Only the people on this item, or a manager, can move it';
  }
}

/**
 * What the item still lacks for an action: for the approver, a title and (where its type has them) a
 * category; a note; a link. A card moves on through its making with nothing typed in first (owner,
 * 2027-01-02: "Free while it's made"): the copy, the design and an approver are not asked for, and
 * with no approver any manager decides it (mayAct).
 */
export function missingFor(action: Action, item: ItemState, opts: { files?: number; note?: string | null; url?: string | null } = {}): string | null {
  const f = flowOf(item.section);
  switch (action) {
    case 'copy_ready':
    case 'design_ready': return null;
    case 'submit':
      if (!item.title.trim() || item.title === UNTITLED) return 'Give it a title first';
      if (!item.category && f.needsCategory) return 'Choose a category first';
      return null;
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

/**
 * What an action writes besides the status. `version` goes up when changes are asked, so the next decision is a new one.
 *
 * Back to Draft does to an approval what an edit of the copy or design does (editEffect, reapprove):
 * from Approved, the approval no longer counts - a new version, no decision, not sent - so it is
 * approved again before it goes out. From Waiting for approval, the request is taken back (not sent);
 * nothing was decided, so the version stays. The decisions already made stay in the approval history.
 */
export function afterAction(
  action: Action, item: { version: number; status?: string }, actorId: string, opts: { note?: string | null; url?: string | null }, now: Date,
) {
  const note = (opts.note ?? '').trim().slice(0, 1_000) || null;
  switch (action) {
    case 'to_draft':
      return item.status === 'approved'
        ? { submittedAt: null, decidedAt: null, decidedById: null, decisionNote: null, version: item.version + 1 }
        : { submittedAt: null };
    case 'submit': return { submittedAt: now };
    case 'approve': return { decidedAt: now, decidedById: actorId, decisionNote: note };
    case 'ask_changes': return { decidedAt: now, decidedById: actorId, decisionNote: note, version: item.version + 1 };
    case 'publish': {
      // every link pasted, one per line (a card of eleven Stories has eleven); a channel with no link
      // keeps what was typed, as before, when it is not a list of links
      const r = publishedLinks(opts.url);
      const url = r.links.length ? r.links.join('\n') : (opts.url ?? '').trim().slice(0, 600);
      return { publishedAt: now, publishedUrl: url || null };
    }
    case 'reopen': return { submittedAt: null, decidedAt: null, decidedById: null, decisionNote: null, publishedAt: null, publishedUrl: null };
    default: return {};
  }
}

// ── dragging a card to another column ────────────────────────────────────────────────────────────

/**
 * The Board as a pipeline (owner, 2026-12-31: "similar to pipline that we can drag it to next step").
 * A card dropped on a column takes the same steps the item's buttons take, each checked by the same
 * rules (decide), so a drag can do nothing a button could not:
 *
 *   - one step: the action that goes from its column to that one (Copy ready, Approve, Mark published...);
 *   - ahead through the making of it, each of its own steps in turn, stopping at the first one still
 *     missing something: Draft → Copy ready → Design ready → Waiting for approval for most work (a drop
 *     on Waiting for approval sends it). A type of work without a step skips its column (SEO work has no
 *     design, a report no design, admin work only "done"), and one without approval goes on to Published;
 *   - never past the approver: only they (with none chosen, a manager) approve it or ask for changes,
 *     from Waiting for approval;
 *   - back to Draft (owner, 2026-12-31: "Allow dragging back to Draft"), or to any stage of its making
 *     (owner, 2027-01-02: "Free while it's made": forward or back), from any stage before Published, by
 *     anyone on the item or a manager: back to Draft, then on to that stage. An approval already given,
 *     or a request not yet decided, no longer counts (afterAction), so the page asks first. Published
 *     stays published.
 */
const MAKING_STEP: Partial<Record<Status, DutyKind>> = { copy_ready: 'write_copy', design_ready: 'design', waiting_approval: 'approve', changes_asked: 'approve', approved: 'approve' };
const STEP_WORD: Partial<Record<DutyKind, string>> = { write_copy: 'copy', design: 'design', approve: 'approval' };

/** The columns an item of this type passes through while it is made: to its approver, or (with none) to done. */
function makingOf(f: Flow): Status[] {
  const out: Status[] = ['draft'];
  if (flowHas(f, 'write_copy')) out.push('copy_ready');
  if (flowHas(f, 'design')) out.push('design_ready');
  out.push(flowHas(f, 'approve') ? 'waiting_approval' : 'published');
  return out;
}

/** The one action that takes an item of this type from one column to another, if there is one. */
const stepBetween = (from: string, to: Status, f: Flow) => ACTIONS.find((a) => (fromOf(a, f) as readonly string[]).includes(from) && TO[a] === to);

export function movePath(from: string, to: string, f: Flow = flowOf(null)): { actions: Action[] } | { refused: string } {
  if (!isStatus(to)) return { refused: 'Choose a column to move it to' };
  if (from === to) return { refused: `It is already in ${STATUS_LABEL[to]}` };
  const step = MAKING_STEP[to];
  if (step && !flowHas(f, step)) return { refused: `${f.section ? `${SECTION_LABEL[f.section]} work` : 'This item'} has no ${STEP_WORD[step]} step` };
  const one = stepBetween(from, to, f);
  if (one) return { actions: [one] };
  const making = makingOf(f);
  const i = making.indexOf(from as Status);
  const j = making.indexOf(to);
  if (i >= 0 && j > i) return { actions: making.slice(i, j).map((s, k) => stepBetween(s, making[i + k + 1], f)!) };
  // back to an earlier stage of its making, or from a decision back into it: to Draft, then on to it
  if (j > 0 && to !== 'published' && BEFORE_PUBLISHED.includes(from as Status)) {
    return { actions: ['to_draft', ...making.slice(0, j).map((s, k) => stepBetween(s, making[k + 1], f)!)] };
  }
  if (from === 'published') return { refused: to === 'draft' ? 'Published content stays published: it cannot go back to Draft' : 'Published content stays published' };
  if (from === 'cancelled') return { refused: 'It is cancelled: reopen it first (it goes back to Draft)' };
  if (to === 'approved') return { refused: 'Its approver approves it (with none chosen, a manager), once it is waiting for approval: send it for approval first' };
  if (to === 'changes_asked') return { refused: 'Its approver asks for changes (with none chosen, a manager), once it is waiting for approval' };
  if (to === 'published') return { refused: flowHas(f, 'approve') ? 'It can be marked published once it is approved' : 'It can be marked done once its own steps are done' };
  if (from === 'waiting_approval') return { refused: 'It is waiting for its approver: they approve it or ask for changes. Or take it back to Draft' };
  if (from === 'approved') return { refused: 'It is approved. Change its copy or design in the item, and it goes back to Design ready by itself' };
  return { refused: 'Cards move forward or back while they are made. To change what it says, open it and edit it' };
}

/** What a drop asks before it is made: what needs to change, the link to the post, or a yes to cancel. */
export type MoveAsk = 'note' | 'url' | 'confirm' | null;

/**
 * Whether this person may move this item to that column now. Each step is checked in turn on the
 * item as the steps before it leave it. With `asking`, the note and the link an action needs are not
 * counted as missing: the page asks for them when the card is dropped (as `available` does for the buttons).
 */
export function decideMove(
  item: ItemState, to: string, actor: Actor,
  opts: { files?: number; note?: string | null; url?: string | null } = {}, asking = false,
): { to: Status; actions: Action[]; froms: Status[]; asks: MoveAsk } | { refused: string } {
  const path = movePath(item.status, to, flowOf(item.section));
  if ('refused' in path) return path;
  let state = item;
  const froms: Status[] = [];
  for (const a of path.actions) {
    froms.push(state.status as Status);
    const asked = asking && (a === 'ask_changes' || a === 'publish');
    const d = asked
      ? (() => { const who = mayAct(a, state, actor); return who ? { refused: who } : { to: TO[a] }; })()
      : decide(a, state, actor, opts);
    if ('refused' in d) return d;
    state = { ...state, status: d.to };
  }
  const last = path.actions[path.actions.length - 1];
  // a move back asks first only when it undoes something the approver has: their approval, or the request
  const undoes = path.actions[0] === 'to_draft' && (item.status === 'approved' || item.status === 'waiting_approval');
  const asks: MoveAsk = last === 'ask_changes' ? 'note' : last === 'publish' ? 'url' : last === 'cancel' || undoes ? 'confirm' : null;
  return { to: state.status as Status, actions: path.actions, froms, asks };
}

/**
 * The steps a move finishes (each from the column it leaves), and the latest of them today: a late step
 * moves on only with a reason (owner, 2026-12-31: "Required before it moves on"), the same on a drag
 * as on a button. One reason covers every late step of one move, and is kept on each step's row.
 */
export function stepsOfMove(actions: Action[], froms: readonly string[], it: DutyItem, today: string) {
  const done = actions.map((a, i) => stepDone(a, { ...it, status: froms[i] ?? it.status }, today))
    .filter((d): d is NonNullable<ReturnType<typeof stepDone>> => !!d);
  const latest = done.reduce<(typeof done)[number] | null>((w, d) => (d.daysLate > (w?.daysLate ?? 0) ? d : w), null);
  return { done, latest };
}

/**
 * Every column a card could go to from where it is, each allowed or with the reason it is not. With
 * the item's days (`dated`), each allowed one says how late its latest step is today, so the page asks
 * for the reason before it moves.
 */
export function moveOptions(
  item: ItemState, actor: Actor, files: number, dated?: { it: DutyItem; today: string },
): { to: Status; missing: string | null; asks: MoveAsk; late: number; due: string | null }[] {
  return STATUSES.filter((s) => s !== item.status).map((s) => {
    const d = decideMove(item, s, actor, { files }, true);
    if ('refused' in d) return { to: s, missing: d.refused, asks: null, late: 0, due: null };
    const latest = dated ? stepsOfMove(d.actions, d.froms, dated.it, dated.today).latest : null;
    return { to: s, missing: null, asks: d.asks, late: latest?.daysLate ?? 0, due: latest?.due ?? null };
  });
}

// ── the latest on a card ─────────────────────────────────────────────────────────────────────────

const FIELD_LABEL: Record<string, string> = {
  title: 'the title', category: 'the category', approach: 'the approach', channels: 'the channels', project: 'the project',
  publishAt: 'the day it goes out', copyDueOn: 'the copy due day', designDueOn: 'the design due day',
  ownerId: 'the writer', designerId: 'the designer', approverId: 'the approver', taggedIds: 'who is tagged', copyText: 'the copy', hashtags: 'the hashtags',
  visualGuide: 'the visual guideline', canvaUrl: 'the Canva link', budget: 'the budget', budgetNote: 'the budget note', marketingBudgetId: 'the Ad Budget',
};

export interface LatestLine { kind: 'chat' | 'moved' | 'edited' | 'made'; byId: string | null; text: string; at: Date }

/**
 * The newest thing that happened to an item, for its card: the last chat line, or the last change in
 * its audit trail (made, moved along, edited), whichever is later. Who and when come with it.
 */
export function latestUpdate(
  chat: { authorId: string; body: string; createdAt: Date } | null | undefined,
  log: { userId: string | null; action: string; metadata: unknown; createdAt: Date } | null | undefined,
): LatestLine | null {
  const fromChat: LatestLine | null = chat
    ? { kind: 'chat', byId: chat.authorId, text: chat.body.replace(/\s+/g, ' ').trim().slice(0, 160), at: chat.createdAt }
    : null;
  let fromLog: LatestLine | null = null;
  if (log) {
    const m = (log.metadata ?? {}) as { action?: unknown; status?: { to?: unknown }; fields?: unknown };
    const to = m.status && isStatus(m.status.to) ? m.status.to : null;
    let text: string;
    let kind: LatestLine['kind'] = 'edited';
    if (log.action === 'create') { text = 'made it'; kind = 'made'; }
    else if (isAction(m.action)) { text = VERB[m.action]; kind = 'moved'; }
    else if (to) { text = `moved it to ${STATUS_LABEL[to]}`; kind = 'moved'; }
    else {
      const fields = Array.isArray(m.fields) ? m.fields.filter((f): f is string => typeof f === 'string' && !!FIELD_LABEL[f]) : [];
      text = fields.length ? `changed ${fields.slice(0, 3).map((f) => FIELD_LABEL[f]).join(', ')}${fields.length > 3 ? ` and ${fields.length - 3} more` : ''}` : 'changed it';
    }
    fromLog = { kind, byId: log.userId, text, at: log.createdAt };
  }
  if (!fromChat) return fromLog;
  if (!fromLog) return fromChat;
  return fromChat.at.getTime() >= fromLog.at.getTime() ? fromChat : fromLog;
}

// ── editing ──────────────────────────────────────────────────────────────────────────────────────

/** The fields that ARE the content: changing them after approval means it must be approved again. */
export const CONTENT_FIELDS = ['copyText', 'hashtags', 'visualGuide', 'canvaUrl'] as const;
/** What may still change on a published item: what it really cost, and who is tagged on it. */
const AFTER_PUBLISHED = ['budget', 'budgetNote', 'marketingBudgetId', 'taggedIds'];

/**
 * What an edit does, by the item's status and which fields it changes:
 *   cancelled          nothing changes: reopen it first
 *   published          only the budget (what it really cost) and the people tagged
 *   waiting approval   not the content: the approver decides first; dates, people and budget may change
 *   approved           a content change takes it back to Design ready, to be approved again
 */
export function editEffect(status: string, changed: string[]): { refused: string } | { to: Status | null; reapprove: boolean } {
  const content = changed.some((f) => (CONTENT_FIELDS as readonly string[]).includes(f));
  if (status === 'cancelled') return { refused: 'This item is cancelled. Reopen it first' };
  if (status === 'published') {
    return changed.every((f) => AFTER_PUBLISHED.includes(f)) ? { to: null, reapprove: false } : { refused: 'Published content is kept as it went out. Only its budget and who is tagged can change' };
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
  taggedIds?: string[] | null;
  publishAt: Date | null; copyDueOn: Date | null; designDueOn: Date | null;
  /** Its type of work (flowOf); empty: every step. */
  section?: string | null;
  /** Its category: the colour of its duties. */
  category?: string | null;
  /** Its project, as typed on it. */
  project?: string | null;
  /** How long its work takes, in minutes; null: not said. */
  estimateMinutes?: number | null;
}
/** A line of someone's duties: one of their own, or an item they are tagged on ('tagged'). */
export type DutyLineKind = DutyKind | 'tagged';
export interface Duty {
  itemId: string; title: string; status: string; kind: DutyLineKind; label: string; due: string | null; overdue: boolean; today: boolean;
  /** The item's type of work (post, design, video, SEO...), when it has one. */
  section?: string;
  /** The item's category (its colour on My duties), when it has one. */
  category?: string;
  /** The item's project (The Panora Pattaya...), when it has one. */
  project?: string;
  /**
   * The item's time (estimate_minutes), on the one line of theirs that carries the work: their first
   * line on it that is not approving (a writer who designs it too counts it once). null: not said yet.
   * Absent on their other lines, on an approval and on a tagged line: those add no hours.
   */
  minutes?: number | null;
  /** Whose duty it is, on a group's list (My duties' All, Team or Marketing team, 2027-01-02); absent on one person's. */
  userId?: string;
}

/** What the item waits for, said to the people tagged on it: its next step. */
const WAITS_FOR: Record<DutyKind, string> = {
  write_copy: 'the copy', design: 'the design', send_for_approval: 'sending for approval', approve: 'the approver',
  fix_changes: 'the changes asked', publish: 'publishing',
};
const STEP_ORDER: readonly DutyKind[] = ['write_copy', 'design', 'send_for_approval', 'approve', 'publish'];
/** The step done to reach each column (none for Draft); what comes after it is what the item waits for. */
const REACHED_BY: Partial<Record<Status, DutyKind>> = { copy_ready: 'write_copy', design_ready: 'design' };

/** The step an open item waits for next, by its own steps; null once it is no longer open. */
export function nextStep(status: string, f: Flow): DutyKind | null {
  switch (status) {
    case 'waiting_approval': return 'approve';
    case 'changes_asked': return 'fix_changes';
    case 'approved': return 'publish';
    case 'draft': case 'copy_ready': case 'design_ready': {
      const after = REACHED_BY[status as Status];
      const from = after ? STEP_ORDER.indexOf(after) : -1;
      return f.steps.find((k) => STEP_ORDER.indexOf(k) > from) ?? null;
    }
    default: return null;
  }
}

/**
 * An item someone is tagged on, as a line of their duties (owner, 2026-12-31: "show the item in their
 * My duties"): what it waits for now, due when that step is. Not when they have a duty of their own on it.
 */
export function taggedLineOn(userId: string, it: DutyItem): { label: string; due: string | null } | null {
  if (!(it.taggedIds ?? []).includes(userId)) return null;
  const next = nextStep(it.status, flowOf(it.section));
  if (!next) return null;
  return { label: `Tagged · waits for ${WAITS_FOR[next]}`, due: dueFor(next, it) };
}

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

/**
 * Everything waiting on this person, overdue first, then by due day; undated last. With `tagged`, the
 * items they are tagged on too (their My duties). Without it, only their own: the Team report and the
 * morning count judge each person by what is theirs to do.
 */
export function dutiesOf(userId: string, items: DutyItem[], today: string, opts: { tagged?: boolean } = {}): Duty[] {
  const out: Duty[] = [];
  const line = (it: DutyItem, kind: DutyLineKind, label: string, due: string | null): Duty => ({
    itemId: it.id, title: it.title, status: it.status, kind, label, due, overdue: !!due && due < today, today: due === today,
    // its type of work, so My duties can show one type only, and its category, for its colour (owner,
    // 2027-01-02: "every category needs a different colour"); none said: not sent
    ...(it.section ? { section: it.section } : {}),
    ...(it.category ? { category: it.category } : {}),
    // its project, for the Project filter (owner, 2027-01-02: "we make design and creative under different projects")
    ...(it.project?.trim() ? { project: it.project.trim() } : {}),
  });
  for (const it of items) {
    const own = dutiesOn(userId, it);
    const labels = flowOf(it.section).labels;
    let timed = false;
    for (const d of own) {
      const l = line(it, d.kind, labels[d.kind], d.due);
      if (!timed && d.kind !== 'approve') { l.minutes = it.estimateMinutes ?? null; timed = true; }
      out.push(l);
    }
    const t = opts.tagged && !own.length ? taggedLineOn(userId, it) : null;
    if (t) out.push(line(it, 'tagged', t.label, t.due));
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
    // of the open ones, those waiting for their decision (the Marketing manager's card shows it apart)
    toApprove: duties.filter((d) => d.kind === 'approve').length,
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
    // an open position's place (marketing-team.rules.ts asHeld) has nobody to remind
    if (userId && !isPositionRef(userId) && !it.remindersSent.includes(key)) out.push({ kind, userId, key });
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
/** Monday to Friday: a monthly plan "on a working day" moves to the next of these (public holidays are not known). */
export const WORKING_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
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
  // a monthly plan on a working day (owner, 2027-01-01: "1st working day", "last week of the month"): its
  // day moves to the next Monday to Friday. Said with `workingDay`; an edit that does not say keeps what
  // the plan had. The weekdays of a weekly plan never carry over to a monthly one
  const workingDay = has('workingDay') ? r.workingDay === true : cur.repeat === 'monthly' && (cur.weekdays ?? []).length > 0;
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
      repeat: repeat as Repeat, weekdays: repeat === 'weekly' ? weekdays : workingDay ? [...WORKING_WEEKDAYS] : [],
      monthDay: repeat === 'monthly' ? monthDay : null, time,
      copyLeadDays, designLeadDays, startsOn, endsOn, active,
    },
    problems: [],
  };
}

const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/**
 * The day of a month a monthly plan goes out: its day (the last day of a shorter month), moved to the
 * next of its weekdays when it has any - "the 1st, or the next working day". It stays in its month: past
 * the month's end it is the last of those weekdays before. Public holidays are not known here.
 */
export function monthlyDay(y: number, m0: number, monthDay: number, weekdays: number[]): number {
  const last = daysInMonth(y, m0);
  const base = Math.min(monthDay, last);
  if (!weekdays.length) return base;
  const wd = (d: number) => new Date(Date.UTC(y, m0, d)).getUTCDay();
  for (let d = base; d <= last; d += 1) if (weekdays.includes(wd(d))) return d;
  for (let d = base - 1; d >= 1; d -= 1) if (weekdays.includes(wd(d))) return d;
  return base;
}

/** The publish days of a plan between two days, both included, in order. At most 400. */
export function planDays(plan: PlanShape, from: string, to: string): string[] {
  if (!plan.active || !isDay(from) || !isDay(to)) return [];
  const start = from > plan.startsOn ? from : plan.startsOn;
  const end = plan.endsOn && plan.endsOn < to ? plan.endsOn : to;
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 400; d = addDays(d, 1)) {
    const t = new Date(`${d}T00:00:00Z`);
    if (plan.repeat === 'weekly' && plan.weekdays.includes(t.getUTCDay())) out.push(d);
    if (plan.repeat === 'monthly' && plan.monthDay && t.getUTCDate() === monthlyDay(t.getUTCFullYear(), t.getUTCMonth(), plan.monthDay, plan.weekdays)) out.push(d);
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

// ── files on a card ──────────────────────────────────────────────────────────────────────────────

/**
 * What a card shows of each uploaded file (owner, 2026-12-31: "every file we uploaded need to show in
 * the pipeline board so it will be visual"): a photo is a picture, a video and a PDF open in place, any
 * other file is a chip with its type. Read from the file's type, else from its name's ending.
 */
export type FileKind = 'image' | 'video' | 'pdf' | 'file';

const ENDING = (name: string | null | undefined) => {
  const m = /\.([a-z0-9]{1,8})$/i.exec((name ?? '').trim());
  return m ? m[1].toLowerCase() : '';
};
const IMAGE_ENDINGS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'];
const VIDEO_ENDINGS = ['mp4', 'mov', 'm4v', 'webm', 'avi', 'mkv'];

export function fileKind(contentType: string | null | undefined, name: string | null | undefined): FileKind {
  const t = (contentType ?? '').toLowerCase().split(';')[0].trim();
  const end = ENDING(name);
  // an SVG or a HEIC photo is not drawn as a picture: browsers do not all show them, so they stay a chip
  if (t === 'image/svg+xml' || t === 'image/heic' || t === 'image/heif' || ['svg', 'heic', 'heif'].includes(end)) return 'file';
  const untyped = !t || t === 'application/octet-stream';
  if (t.startsWith('image/') || (untyped && IMAGE_ENDINGS.includes(end))) return 'image';
  if (t.startsWith('video/') || (untyped && VIDEO_ENDINGS.includes(end))) return 'video';
  if (t === 'application/pdf' || end === 'pdf') return 'pdf';
  return 'file';
}

const TYPE_NAME: Record<string, string> = {
  pdf: 'PDF', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel', csv: 'CSV', ppt: 'PowerPoint', pptx: 'PowerPoint',
  zip: 'ZIP', rar: 'RAR', ai: 'Illustrator', psd: 'Photoshop', svg: 'SVG', heic: 'HEIC', txt: 'Text',
};

/** The short type a chip shows: "JPG", "MP4", "PDF", "Word"... else "File". */
export function fileTypeLabel(contentType: string | null | undefined, name: string | null | undefined): string {
  const end = ENDING(name);
  if (TYPE_NAME[end]) return TYPE_NAME[end];
  if (end) return end.toUpperCase();
  const t = (contentType ?? '').toLowerCase();
  if (t.startsWith('image/')) return 'Photo';
  if (t.startsWith('video/')) return 'Video';
  if (t === 'application/pdf') return 'PDF';
  return 'File';
}

export interface FileRow { id: string; entityId: string; name: string | null; contentType: string | null; size: number | null; uploadedById: string | null; createdAt: Date }

/**
 * Each item's files in the order a card and its viewer use: the photos first, oldest first (the first
 * is the cover), then the other files, oldest first. Whatever order the database gave them in.
 */
export type KindedFile = FileRow & { kind: FileKind; type: string };

export function cardFilesOf(rows: FileRow[]): Map<string, KindedFile[]> {
  const by = new Map<string, KindedFile[]>();
  for (const r of rows) {
    const list = by.get(r.entityId) ?? [];
    list.push({ ...r, kind: fileKind(r.contentType, r.name), type: fileTypeLabel(r.contentType, r.name) });
    by.set(r.entityId, list);
  }
  const rank = (k: FileKind) => (k === 'image' ? 0 : 1);
  for (const list of by.values()) {
    list.sort((a, b) => rank(a.kind) - rank(b.kind) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  }
  return by;
}

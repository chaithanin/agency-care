import { can } from '../common/role-access';
import { marketingAllowed } from '../common/marketing-preview';
import {
  APPROACHES, APPROACH_LABEL, CHANNELS, CHANNEL_LABEL, CONTENT_ROLES, NOTHING_TYPED, SECTIONS, SECTION_LABEL, STATUS_LABEL,
  canvaLink, cleanItem, cleanPlan, isDay, isStatus, type Status,
} from '../marketing-content/marketing-content.rules';
import { MAX_REPEATS, normaliseTime, repeatDates } from '../task/task-repeat.rules';
import { cleanReply, estimateTokens, type FiguresCard, type SummaryRow } from '../search-agent/search-agent.rules';
import type { StaffEntry } from '../common/staff-search';

/**
 * The Marketing AI chat (owner, 2027-01-02): a chat in the Content item window's bottom bar and on every
 * Marketing page that fills the open item, makes items, plans and tasks, sends approved work to the
 * Social Center, pulls the marketing figures and writes captions and ideas, with Canva links.
 *
 * A SIBLING of the search agent, not a mode of it: a different set of people (the marketing team and
 * managers, not everyone), different tools and three AIs instead of one. It shares the agent's pieces
 * (the model's lead-in check, the token estimate, the figure and summary shapes, the usage table) and
 * its rules:
 *   1. the model picks ONE tool and its arguments; the server runs it as the person;
 *   2. nothing is written without the person's Confirm, which calls the system's own endpoint as them
 *      (the endpoint fixed in the browser per kind); filling the open form is not a write, Save is;
 *   3. figures never come from the model: they are read from the page's own service.
 */

/** Who may use it: the people the Content Planner is open to (and the Marketing department, by the guard). */
export const MARKETING_CHAT_ROLES = CONTENT_ROLES;
export const chatAllowed = (user: { role?: string | null; activeRole?: string | null } | null | undefined) => can(user, MARKETING_CHAT_ROLES);
/** The Marketing Report's own roles: the ads figures are read as that page reads them. */
export const ADS_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;

// ── The tools ────────────────────────────────────────────────────────────────────────────────────

export const TOOLS = {
  fill_page: 'Fill fields of the Content item open on screen, new or saved (the person still presses Save).',
  make_item: 'Prepare a NEW Content Planner item (a post, banner, video, blog...) for the person to Confirm.',
  make_plan: 'Prepare a repeating plan that makes an item every week or every month, for the person to Confirm.',
  make_task: 'Prepare a task for the person or a colleague, once or repeating daily or weekly, for the person to Confirm.',
  post_item: 'Post an approved Content item through the Social Center, or schedule its approved post.',
  figures: 'Show marketing figures: ads, seo, posting or planner.',
  ideas: 'Write captions, hooks, post ideas or hashtags.',
  canva: 'Attach a Canva design link to the open item, open a design, or open Canva\'s Content Planner.',
  help: 'Say what this chat can do.',
} as const;
export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

/** The fields of a Content item the chat may fill: the item window's own names (web ContentItemDialog `Form`). */
export const FILL_KEYS = [
  'title', 'category', 'approach', 'channels', 'project', 'section', 'publishAt', 'copyDueOn', 'designDueOn',
  'ownerId', 'designerId', 'approverId', 'copyText', 'hashtags', 'visualGuide', 'canvaUrl',
] as const;
export type FillKey = (typeof FILL_KEYS)[number];
/** Locked while the item waits for approval, as in the item window. */
export const CONTENT_KEYS: readonly FillKey[] = ['copyText', 'hashtags', 'visualGuide', 'canvaUrl'];
export type FillValues = Partial<Record<FillKey, string | string[]>>;

export const FIELD_LABEL: Record<FillKey, string> = {
  title: 'Title', category: 'Category', approach: 'Approach', channels: 'Channels', project: 'Project', section: 'Type of work',
  publishAt: 'Goes out', copyDueOn: 'Copy due', designDueOn: 'Design due', ownerId: 'Writer', designerId: 'Designer', approverId: 'Approver',
  copyText: 'Copy', hashtags: 'Hashtags', visualGuide: 'Visual guide', canvaUrl: 'Canva link',
};

/** The longest each argument may be, as the model sends it. Arguments not named for a tool are dropped. */
const ARG_LIMITS: Record<string, number> = {
  title: 160, copyText: 5000, hashtags: 500, category: 60, approach: 40, channels: 200, project: 120, section: 60,
  publishAt: 20, copyDueOn: 10, designDueOn: 10, owner: 80, designer: 80, approver: 80, visualGuide: 4000, canvaUrl: 600,
  repeat: 20, weekdays: 80, monthDay: 4, time: 8, startsOn: 10, endsOn: 10, copyLeadDays: 3, designLeadDays: 3,
  details: 2000, due: 10, assignee: 80, until: 10,
  item: 160, when: 20,
  topic: 20, from: 10, to: 10,
  kind: 20, for: 200,
  action: 20, url: 600,
};
const ITEM_ARGS = ['title', 'copyText', 'hashtags', 'category', 'approach', 'channels', 'project', 'section', 'publishAt', 'copyDueOn', 'designDueOn', 'owner', 'designer', 'approver', 'visualGuide', 'canvaUrl'];
export const TOOL_ARGS: Record<ToolName, readonly string[]> = {
  fill_page: ITEM_ARGS,
  make_item: ITEM_ARGS,
  make_plan: [...ITEM_ARGS.filter((k) => !['publishAt', 'copyDueOn', 'designDueOn', 'hashtags', 'canvaUrl'].includes(k)), 'repeat', 'weekdays', 'monthDay', 'time', 'startsOn', 'endsOn', 'copyLeadDays', 'designLeadDays'],
  make_task: ['title', 'details', 'due', 'time', 'assignee', 'repeat', 'until'],
  post_item: ['item', 'when'],
  figures: ['topic', 'from', 'to'],
  ideas: ['kind', 'for', 'items'],
  canva: ['action', 'url'],
  help: [],
};
export const MAX_IDEAS = 6;

export type Args = Record<string, string | string[]>;

const oneLine = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const keepLines = (s: unknown, n: number) => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n);
const MULTILINE = new Set(['copyText', 'visualGuide', 'details']);

/** The arguments a tool has, each clipped; the rest are dropped. Ideas stay a list. */
export function argsFor(tool: ToolName, raw: Record<string, unknown>): Args {
  const out: Args = {};
  for (const k of TOOL_ARGS[tool]) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'items') {
      const list = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' || typeof x === 'number').map((x) => keepLines(x, 600)).filter(Boolean).slice(0, MAX_IDEAS);
      if (list.length) out.items = list;
      continue;
    }
    if (Array.isArray(v)) { out[k] = v.map((x) => oneLine(x, 40)).filter(Boolean).join(', ').slice(0, ARG_LIMITS[k] ?? 200); continue; }
    if (typeof v === 'object') continue;
    const s = MULTILINE.has(k) ? keepLines(v, ARG_LIMITS[k] ?? 200) : oneLine(v, ARG_LIMITS[k] ?? 200);
    if (s) out[k] = s;
  }
  return out;
}

export interface ChatPlan { tool: ToolName; args: Args; reply: string | null }

/** The model's answer, or null when it is not one of the tools in the shape asked for. */
export function parsePlan(text: unknown): ChatPlan | null {
  let s = String(text ?? '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) s = fenced[1].trim();
  // a model that wrote words around its JSON: the object itself
  if (!s.startsWith('{')) { const a = s.indexOf('{'); const b = s.lastIndexOf('}'); if (a >= 0 && b > a) s = s.slice(a, b + 1); }
  let raw: unknown;
  try { raw = JSON.parse(s); } catch { return null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const tool = oneLine(o.tool, 40) as ToolName;
  if (!TOOL_NAMES.includes(tool)) return null;
  const args = o.args && typeof o.args === 'object' && !Array.isArray(o.args) ? (o.args as Record<string, unknown>) : {};
  return { tool, args: argsFor(tool, args), reply: cleanReply(o.reply) };
}

// ── The page the chat is on ──────────────────────────────────────────────────────────────────────

export interface PageContext {
  path: string;
  /** The Content item window, when the chat was opened from it; id null = a new item, not saved yet. */
  item: { id: string | null; status: Status | null; form: FillValues } | null;
}

/** What the browser says about the page, cleaned: only an item's own marketing fields, never a customer. */
export function cleanPage(raw: unknown): PageContext {
  const r = (raw ?? {}) as { path?: unknown; item?: { id?: unknown; status?: unknown; form?: unknown } | null };
  const path = typeof r.path === 'string' && r.path.startsWith('/') ? r.path.slice(0, 200) : '/';
  if (!r.item || typeof r.item !== 'object') return { path, item: null };
  const f = (r.item.form && typeof r.item.form === 'object' ? r.item.form : {}) as Record<string, unknown>;
  const form: FillValues = {};
  for (const k of FILL_KEYS) {
    const v = f[k];
    if (Array.isArray(v)) form[k] = v.map((x) => oneLine(x, 40)).filter(Boolean).slice(0, 12);
    else if (typeof v === 'string' && v.trim()) form[k] = k === 'copyText' ? keepLines(v, 1500) : k === 'visualGuide' ? keepLines(v, 600) : oneLine(v, 600);
  }
  const id = typeof r.item.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.item.id) ? r.item.id : null;
  return { path, item: { id, status: isStatus(r.item.status) ? r.item.status : null, form } };
}

const PAGE_NAMES: [RegExp, string][] = [
  [/^\/marketing\/content(\/|$)/, 'Content Planner'],
  [/^\/marketing\/seo-ranking(\/|$)/, 'SEO Ranking'],
  [/^\/social-center(\/|$)/, 'Social Center'],
  [/^\/social(\/|$)/, 'Social Media'],
  [/^\/marketing\/campaigns(\/|$)/, 'Meta Campaigns'],
  [/^\/marketing\/results(\/|$)/, 'Campaign Results'],
  [/^\/marketing\/leads(\/|$)/, 'Meta Leads'],
  [/^\/marketing\/whatsapp(\/|$)/, 'WhatsApp Inbox'],
  [/^\/marketing\/budgets(\/|$)/, 'Ad Budgets'],
  [/^\/marketing\/drafts(\/|$)/, 'Ad Drafts'],
  [/^\/marketing\/creatives(\/|$)/, 'Creative Library'],
  [/^\/marketing\/audiences(\/|$)/, 'Audiences & Conversions'],
  [/^\/reports(\/|$)/, 'Marketing Report'],
  [/^\/settings\/integrations\/social(\/|$)/, 'Social connections'],
];
export const pageName = (path: string) => PAGE_NAMES.find(([re]) => re.test(path))?.[1] ?? 'a Marketing page';

// ── Matching the words to the planner's choices ──────────────────────────────────────────────────

export interface Choice { code: string; name: string }
export interface PlannerChoices { categories: Choice[]; people: { id: string; name: string }[] }

/** Letters and digits kept for matching: English and Thai (names may be typed in Thai). Built from char codes: no Thai in this file. */
const WORD_GAP = new RegExp(`[^a-z0-9${String.fromCharCode(0x0e00)}-${String.fromCharCode(0x0e7f)}]+`, 'g');
const norm = (s: string) => s.toLowerCase().replace(WORD_GAP, ' ').trim();

/** One choice for the words: its code or name exactly, else the only one whose name starts with or holds them. */
export function pickOne(word: string, options: readonly Choice[], also: Record<string, string> = {}): { code: string | null; problem: string | null } {
  const w = norm(word);
  if (!w) return { code: null, problem: null };
  if (also[w]) return { code: also[w], problem: null };
  const exact = options.find((o) => norm(o.code) === w || norm(o.name) === w);
  if (exact) return { code: exact.code, problem: null };
  const starts = options.filter((o) => norm(o.name).startsWith(w) || norm(o.code).startsWith(w));
  const hits = starts.length ? starts : options.filter((o) => norm(o.name).includes(w));
  if (hits.length === 1) return { code: hits[0].code, problem: null };
  if (hits.length > 1) return { code: null, problem: `"${word}" fits more than one: ${hits.slice(0, 5).map((h) => h.name).join(', ')}` };
  return { code: null, problem: `"${word}" is not one of: ${options.slice(0, 14).map((o) => o.name).join(', ')}` };
}

const APPROACH_CHOICES: Choice[] = APPROACHES.map((code) => ({ code, name: APPROACH_LABEL[code] }));
const APPROACH_ALSO: Record<string, string> = { boost: 'paid', boosted: 'paid', ads: 'paid', ad: 'paid', print: 'offline' };
const CHANNEL_CHOICES: Choice[] = CHANNELS.map((code) => ({ code, name: CHANNEL_LABEL[code] }));
const CHANNEL_ALSO: Record<string, string> = { fb: 'facebook', ig: 'instagram', insta: 'instagram', 'tik tok': 'tiktok', yt: 'youtube', web: 'website', 'e mail': 'email', mail: 'email' };
const SECTION_CHOICES: Choice[] = SECTIONS.map((code) => ({ code, name: SECTION_LABEL[code] }));
const SECTION_ALSO: Record<string, string> = { blog: 'seo_blog', 'seo blog': 'seo_blog', banner: 'design', graphic: 'design', reel: 'video', reels: 'video', clip: 'video', ad: 'ads', newsletter: 'email' };

/** A person on the planner by name: exactly, or the only one whose name holds the words. */
export function pickPerson(word: string, people: PlannerChoices['people']): { id: string | null; name: string | null; problem: string | null } {
  const w = norm(word);
  if (!w) return { id: null, name: null, problem: null };
  const exact = people.filter((p) => norm(p.name) === w);
  const hits = exact.length ? exact : people.filter((p) => norm(p.name).includes(w));
  if (hits.length === 1) return { id: hits[0].id, name: hits[0].name, problem: null };
  if (hits.length > 1) return { id: null, name: null, problem: `More than one person is called "${word}": ${hits.slice(0, 5).map((h) => h.name).join(', ')}` };
  return { id: null, name: null, problem: `Nobody on the marketing team is called "${word}"` };
}

/** A real calendar day, YYYY-MM-DD (the planner's own check). */
export const realDay = (d: string) => isDay(d);

/** "2027-01-05 10:00", "2027-01-05T10:00" or a day alone (10:00 then), as the item window's "Goes out". */
export function moment(raw: string): { value: string | null; problem: string | null } {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):?(\d{2}))?$/.exec(raw.trim());
  if (!m || !realDay(m[1])) return { value: null, problem: `"${raw}" is not a day and time (YYYY-MM-DD HH:MM)` };
  const h = m[2] === undefined ? 10 : Number(m[2]);
  const min = m[3] === undefined ? 0 : Number(m[3]);
  if (h > 23 || min > 59) return { value: null, problem: `"${raw}" is not a time of day` };
  return { value: `${m[1]}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, problem: null };
}

export function hashtagsOf(raw: string): string {
  return [...new Set(raw.split(/[\s,]+/).map((t) => t.replace(/^#+/, '').trim()).filter(Boolean))].map((t) => `#${t}`).join(' ').slice(0, 500);
}

export interface Filled { fields: FillValues; shown: SummaryRow[]; problems: string[] }

/** The model's item arguments, as the item window's fields, each checked against the planner's choices. */
export function fillFrom(args: Args, choices: PlannerChoices): Filled {
  const fields: FillValues = {};
  const shown: SummaryRow[] = [];
  const problems: string[] = [];
  const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  const put = (k: FillKey, v: string | string[], words: string) => { fields[k] = v; shown.push({ label: FIELD_LABEL[k], value: words.length > 90 ? `${words.slice(0, 88)}...` : words }); };

  if (s('title')) put('title', s('title'), s('title'));
  if (s('section')) {
    const c = pickOne(s('section'), SECTION_CHOICES, SECTION_ALSO);
    if (c.code) put('section', c.code, SECTION_LABEL[c.code as keyof typeof SECTION_LABEL]); else problems.push(`Type of work: ${c.problem}`);
  }
  if (s('category')) {
    const c = pickOne(s('category'), choices.categories);
    if (c.code) put('category', c.code, choices.categories.find((x) => x.code === c.code)?.name ?? c.code); else problems.push(`Category: ${c.problem}`);
  }
  if (s('approach')) {
    const c = pickOne(s('approach'), APPROACH_CHOICES, APPROACH_ALSO);
    if (c.code) put('approach', c.code, APPROACH_LABEL[c.code as keyof typeof APPROACH_LABEL]); else problems.push(`Approach: ${c.problem}`);
  }
  if (s('channels')) {
    const codes: string[] = [];
    for (const w of s('channels').split(/,|\band\b|\//i).map((x) => x.trim()).filter(Boolean)) {
      const c = pickOne(w, CHANNEL_CHOICES, CHANNEL_ALSO);
      if (c.code) { if (!codes.includes(c.code)) codes.push(c.code); } else problems.push(`Channel: ${c.problem}`);
    }
    if (codes.length) put('channels', codes, codes.map((c) => CHANNEL_LABEL[c as keyof typeof CHANNEL_LABEL]).join(', '));
  }
  if (s('project')) put('project', s('project'), s('project'));
  if (s('publishAt')) {
    const m = moment(s('publishAt'));
    if (m.value) put('publishAt', m.value, m.value.replace('T', ' ')); else problems.push(`Goes out: ${m.problem}`);
  }
  for (const k of ['copyDueOn', 'designDueOn'] as const) {
    if (!s(k)) continue;
    if (realDay(s(k))) put(k, s(k), s(k)); else problems.push(`${FIELD_LABEL[k]}: "${s(k)}" is not a date (YYYY-MM-DD)`);
  }
  for (const [arg, key] of [['owner', 'ownerId'], ['designer', 'designerId'], ['approver', 'approverId']] as const) {
    if (!s(arg)) continue;
    const p = pickPerson(s(arg), choices.people);
    if (p.id) put(key, p.id, p.name ?? p.id); else problems.push(`${FIELD_LABEL[key]}: ${p.problem}`);
  }
  if (s('copyText')) put('copyText', s('copyText'), s('copyText'));
  if (s('hashtags')) { const h = hashtagsOf(s('hashtags')); if (h) put('hashtags', h, h); }
  if (s('visualGuide')) put('visualGuide', s('visualGuide'), s('visualGuide'));
  if (s('canvaUrl')) {
    const c = canvaLink(s('canvaUrl'));
    if (c.url) put('canvaUrl', c.url, c.url); else problems.push(`Canva link: ${c.problem}`);
  }
  return { fields, shown, problems };
}

/** What the open item lets the chat fill: nothing once published or cancelled, no copy or design while it waits. */
export function withinLocks(filled: Filled, status: Status | null): Filled {
  if (status === 'published' || status === 'cancelled') {
    return { fields: {}, shown: [], problems: [...filled.problems, `This item is ${STATUS_LABEL[status].toLowerCase()}: nothing in it can be changed.`] };
  }
  if (status !== 'waiting_approval') return filled;
  const dropped = CONTENT_KEYS.filter((k) => k in filled.fields);
  if (!dropped.length) return filled;
  const fields = { ...filled.fields };
  for (const k of dropped) delete fields[k];
  const names = new Set(dropped.map((k) => FIELD_LABEL[k]));
  return {
    fields,
    shown: filled.shown.filter((r) => !names.has(r.label)),
    problems: [...filled.problems, `${dropped.map((k) => FIELD_LABEL[k]).join(', ')} stay as they are while the item waits for approval.`],
  };
}

// ── Prepared actions: nothing is written until the person's Confirm ─────────────────────────────────

/**
 * An action, prepared. The browser shows it as a card; only the person's Confirm calls the system's own
 * endpoint, as them. Which endpoint is fixed in the browser per kind, never taken from here.
 */
export type ChatAction =
  | { kind: 'create_item'; summary: SummaryRow[]; body: Record<string, unknown> }
  | { kind: 'create_plan'; summary: SummaryRow[]; body: Record<string, unknown> }
  | { kind: 'create_task'; summary: SummaryRow[]; body: Record<string, unknown>; repeats: number }
  | { kind: 'send_to_social'; summary: SummaryRow[]; itemId: string }
  | { kind: 'schedule_post'; summary: SummaryRow[]; body: { postId: string; accountIds: string[]; intendedAt: string | null } };

/** A new item's body for POST /marketing-content/items, checked by the planner's own rules first. */
export function itemBody(filled: Filled, meId: string, categoryCodes: string[]): { body: Record<string, unknown> | null; problems: string[] } {
  const body: Record<string, unknown> = { approach: 'organic', channels: [], ...filled.fields };
  if (!body.ownerId) body.ownerId = meId;
  const { value, problems } = cleanItem(body, categoryCodes);
  if (problems.includes(NOTHING_TYPED)) return { body: null, problems: [...filled.problems, 'Say at least its title'] };
  if (!value || problems.length) return { body: null, problems: [...filled.problems, ...problems] };
  return { body, problems: filled.problems };
}

const WEEKDAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function weekdaysOf(raw: string): number[] {
  const out = new Set<number>();
  for (const w of raw.toLowerCase().split(/[\s,/]+/).filter((x) => x && x !== 'and')) {
    if (/^[0-6]$/.test(w)) out.add(Number(w));
    else if (w === 'weekdays' || w === 'weekday') [1, 2, 3, 4, 5].forEach((d) => out.add(d));
    else if (w === 'weekend' || w === 'weekends') [0, 6].forEach((d) => out.add(d));
    else { const i = WEEKDAY_NAMES.findIndex((n) => w.startsWith(n)); if (i >= 0) out.add(i); }
  }
  return [...out].sort((a, b) => a - b);
}

/** A repeating plan's body for POST /marketing-content/plans, checked by the planner's own rules first. */
export function planBody(args: Args, choices: PlannerChoices, meId: string, today: string): { body: Record<string, unknown> | null; summary: SummaryRow[]; problems: string[] } {
  const filled = fillFrom(args, choices);
  const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  const rep = s('repeat').toLowerCase();
  const repeat = /month/.test(rep) ? 'monthly' : /week/.test(rep) || (!rep && s('weekdays')) ? 'weekly' : rep;
  const weekdays = weekdaysOf(s('weekdays'));
  const time = normaliseTime(s('time') || '10:00');
  const body: Record<string, unknown> = {
    approach: 'organic', channels: [], ...filled.fields,
    repeat, weekdays, monthDay: s('monthDay') ? Number(s('monthDay')) : null, time: time ?? s('time'),
    startsOn: s('startsOn') || today, endsOn: s('endsOn') || null,
    copyLeadDays: s('copyLeadDays') ? Number(s('copyLeadDays')) : 3, designLeadDays: s('designLeadDays') ? Number(s('designLeadDays')) : 2,
    active: true,
  };
  if (!body.ownerId) body.ownerId = meId;
  const { value, problems } = cleanPlan(body, choices.categories.map((c) => c.code));
  const all = [...filled.problems, ...problems];
  if (!value || all.length) return { body: null, summary: [], problems: all };
  const days = value.repeat === 'weekly'
    ? `Every ${value.weekdays.map((d) => DAY_SHORT[d]).join(', ')} at ${value.time}`
    : `Every month on day ${value.monthDay} at ${value.time}`;
  const summary: SummaryRow[] = [
    ...filled.shown.filter((r) => r.label === 'Title'),
    { label: 'Repeats', value: days },
    { label: 'Starts', value: value.startsOn },
    ...(value.endsOn ? [{ label: 'Ends', value: value.endsOn }] : []),
    ...filled.shown.filter((r) => r.label !== 'Title'),
  ];
  return { body, summary, problems: [] };
}

/** The person a task is for, by name on the staff list; none named: the person asking. */
export function staffPick(word: string, staff: StaffEntry[]): { employeeId: string | null; name: string | null; problem: string | null } {
  const w = word.trim().toLowerCase();
  if (!w) return { employeeId: null, name: null, problem: null };
  const live = staff.filter((p) => p.isActive !== false && p.employeeId);
  const exact = live.filter((p) => [p.name, p.nickname].some((n) => (n ?? '').toLowerCase() === w));
  const hits = exact.length ? exact : live.filter((p) => `${p.name ?? ''} ${p.nickname ?? ''}`.toLowerCase().includes(w));
  if (hits.length === 1) return { employeeId: hits[0].employeeId!, name: hits[0].name ?? word, problem: null };
  if (hits.length > 1) return { employeeId: null, name: null, problem: `More than one person is called "${word}": ${hits.slice(0, 5).map((h) => h.name).join(', ')}` };
  return { employeeId: null, name: null, problem: `Nobody on the staff list is called "${word}"` };
}

/** A task's body for POST /tasks (the fields Add task sends), repeating daily or weekly until a day. */
export function taskBody(args: Args, staff: StaffEntry[], today: string): { body: Record<string, unknown> | null; summary: SummaryRow[]; repeats: number; problems: string[] } {
  const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  const problems: string[] = [];
  const title = s('title').slice(0, 200);
  if (!title) problems.push('Say what the task is');
  const due = s('due') || today;
  if (!realDay(due)) problems.push(`"${due}" is not a date (YYYY-MM-DD)`);
  const time = s('time') ? normaliseTime(s('time')) : null;
  if (s('time') && !time) problems.push(`"${s('time')}" is not a time (HH:MM)`);
  const who = staffPick(s('assignee'), staff);
  if (who.problem) problems.push(who.problem);
  const freq = /week/i.test(s('repeat')) ? 'weekly' : /day|daily/i.test(s('repeat')) ? 'daily' : null;
  let repeats = 1;
  if (freq) {
    if (!s('until')) problems.push('Say until when it repeats');
    else if (!realDay(s('until'))) problems.push(`"${s('until')}" is not a date (YYYY-MM-DD)`);
    else if (realDay(due)) {
      try {
        repeats = repeatDates(due, { freq, until: s('until') }).length;
        if (repeats > MAX_REPEATS) problems.push(`That is ${repeats} tasks; at most ${MAX_REPEATS}`);
      } catch (e) { problems.push((e as Error).message); }
    }
  }
  if (problems.length) return { body: null, summary: [], repeats: 0, problems };
  const body: Record<string, unknown> = {
    title, priority: 'medium', visibility: 'managers', dueDate: due,
    ...(s('details') ? { description: s('details') } : {}),
    ...(time ? { dueTime: time } : {}),
    ...(who.employeeId ? { assignedToId: who.employeeId } : {}),
    ...(freq ? { isRecurring: true, recurringFreq: freq, recurringUntil: s('until') } : {}),
  };
  const summary: SummaryRow[] = [
    { label: 'Task', value: title },
    { label: 'For', value: who.name ?? 'You' },
    { label: freq ? 'First day' : 'Due', value: time ? `${due} ${time}` : due },
    ...(freq ? [{ label: 'Repeats', value: `${freq === 'daily' ? 'Every day' : 'Every week'} until ${s('until')} (${repeats} tasks)` }] : []),
    ...(s('details') ? [{ label: 'Details', value: s('details').length > 90 ? `${s('details').slice(0, 88)}...` : s('details') }] : []),
  ];
  return { body, summary, repeats, problems: [] };
}

/**
 * Whether an item may go to the Social Center, in words when not. ONLY an approved item: a draft, an
 * item waiting for approval or one sent back is never posted. And only through the Social Center,
 * which is open to the system administrator alone for now (MARKETING_PREVIEW_ROLES).
 */
export function postRefusal(item: { title: string; status: string }, user: { role?: string | null; activeRole?: string | null }): string | null {
  const label = isStatus(item.status) ? STATUS_LABEL[item.status] : item.status;
  if (item.status === 'published') return `"${item.title}" is already published.`;
  if (item.status !== 'approved') return `"${item.title}" is not approved yet (it is ${label}). It can be posted once its approver approves it.`;
  if (!marketingAllowed(user)) return 'Posting goes through the Social Center, which only the system administrator can open for now. Ask them to post it, or to open the Social Center to the marketing team.';
  return null;
}

/** The Social Center posts to Facebook and Instagram: the item's channels among those two. */
export const socialPlatforms = (channels: readonly string[]) => (['facebook', 'instagram'] as const).filter((p) => channels.includes(p));

/** "2027-01-05T10:00" Bangkok wall clock as an instant (Bangkok has no summer time: always +07:00). */
export const bangkokInstant = (wall: string) => new Date(`${wall}:00+07:00`).toISOString();

// ── The reply ────────────────────────────────────────────────────────────────────────────────────

export interface LinkCard { kind: 'link'; title: string; url: string; external: boolean; hint: string | null }
export interface IdeasCard { kind: 'ideas'; title: string; use: 'copyText' | 'title' | 'hashtags'; items: string[]; by: string }
export type ChatCard = FiguresCard | LinkCard | IdeasCard;

export interface ChatReply {
  text: string;
  cards: ChatCard[];
  /** Fields for the open item window, filled at once there (visible, Undo-able, Save still needed). */
  fill: { fields: FillValues; shown: SummaryRow[] } | null;
  action: ChatAction | null;
  problems: string[];
  tool: ToolName | null;
  refused: boolean;
  /** The AI that chose the tool, as its chip says it. */
  by: string;
}

export interface ChatTurn { role: 'user' | 'agent'; text: string }

export const HELP_TEXT = 'I can fill the open item (title, type of work, category, copy, dates, people, Canva link), make items, repeat plans, '
  + 'tasks and repeating tasks, send approved work to the Social Center, show the ads, SEO, posting and planner figures, '
  + 'and write captions, hooks and ideas. Nothing is saved or posted until you press Save or Confirm.';

export { estimateTokens };

export function systemPrompt(today: string, choices: PlannerChoices): string {
  const tools = TOOL_NAMES.map((t) => `- ${t}: ${TOOLS[t]} Args: ${TOOL_ARGS[t].join(', ') || 'none'}.`).join('\n');
  return [
    'You are the Marketing chat of a property company\'s internal app. You help the marketing team plan, write and post content.',
    `Today is ${today} (Bangkok).`,
    'Answer with ONE JSON object and nothing else: {"tool": "<one tool>", "args": {...}, "reply": "<a short lead-in>"}.',
    'Tools:',
    tools,
    'Rules:',
    '- When an item window is open (new or saved) and the person describes the item or asks to write or change any of its fields, use fill_page. With no item window open, use make_item.',
    '- fill_page: fill every field the request gives or clearly implies (title, type of work, category, approach, channels, project, dates, people, copy, hashtags, visual guide). Write the copy when asked to.',
    '- Dates are YYYY-MM-DD, a publish moment is YYYY-MM-DD HH:MM, times HH:MM, all Bangkok time.',
    '- People (owner = who writes it, designer, approver, assignee) are the names the person used; never invent people.',
    '- make_plan: repeat is weekly (with weekdays, e.g. "Mon, Thu") or monthly (with monthDay).',
    '- make_task: repeat is daily or weekly, with until (YYYY-MM-DD).',
    '- figures: topic is ads, seo, posting or planner; optional from and to. Never write a figure yourself.',
    '- ideas: kind is captions, hooks, ideas or hashtags; items holds up to six, written for the brief, in the language the person asks for.',
    '- canva: action is attach (with url), open (url optional) or planner.',
    '- The reply is a short lead-in of at most 20 words with no numbers in it.',
    `Categories (code = name): ${choices.categories.map((c) => `${c.code} = ${c.name}`).join('; ')}.`,
    `Approaches: ${APPROACHES.map((a) => APPROACH_LABEL[a]).join(', ')}. Channels: ${CHANNELS.map((c) => CHANNEL_LABEL[c]).join(', ')}.`,
    `Types of work: ${SECTIONS.map((s) => SECTION_LABEL[s]).join(', ')}.`,
  ].join('\n');
}

/** What the model reads: the page, the open item's own fields, the person's own last lines, the request. */
export function buildPrompt(message: string, history: readonly ChatTurn[], page: PageContext): string {
  const lines: string[] = [`Page: ${pageName(page.path)}.`];
  if (page.item) {
    const f = page.item.form;
    const status = page.item.id ? (page.item.status ? STATUS_LABEL[page.item.status] : 'saved') : 'a NEW item, not saved yet';
    lines.push(`An item window is open (${status}). Its fields now:`);
    let any = false;
    for (const k of FILL_KEYS) {
      if (k === 'ownerId' || k === 'designerId' || k === 'approverId') continue; // ids mean nothing to the model
      const v = f[k];
      if (v === undefined || (Array.isArray(v) && !v.length)) continue;
      any = true;
      lines.push(`  ${FIELD_LABEL[k]}: ${Array.isArray(v) ? v.join(', ') : v}`);
    }
    if (!any) lines.push('  (all empty)');
  } else lines.push('No item window is open.');
  const mine = history.filter((t) => t.role === 'user').slice(-4).map((t) => `- ${oneLine(t.text, 300)}`);
  if (mine.length) lines.push('The person said before (oldest first):', ...mine);
  lines.push(`Request: ${oneLine(message, 1000)}`);
  return lines.join('\n');
}

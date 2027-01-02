/**
 * The GTG Online Marketing Plan 2026 as the Content Planner's repeat plans (owner, 2027-01-01). Pure:
 * the service reads the role holders and writes the plans, this says what they are.
 *
 *   "please install this callender planer in our creation and posting calender in marketing page,
 *    - every category need to ave different color this is a repeted plan that we need to do monthly
 *    plan set recurring task under each position related to the content"
 *
 * Owner's choices that day (buttons):
 *  - colours: the plan's task types, each a category of its own colour; today's nine stay for older items;
 *  - positions: Stories, Posts and Construction update → Marketing manager; Video and Investment video →
 *    Video Creation; Google My Business, Blogs, PR and Newsletter → SEO / Website / Email; Ads → Online
 *    analyst; the pictures for posts and ads → Graphic Designer. Whoever holds the position gets the task,
 *    and it moves when the person changes;
 *  - Marketing's jobs only: group shares and Marketplace are Online sales' (no plans here); for the agency
 *    promotion and the price list, Marketing's part is making them (Agency Support sends them);
 *  - one card per task per day ("Google My Business · 13"), its person pasting the links when done.
 *
 * 2027-01-02, the owner again: "make it as standard plan with option to fix the amount of the post
 * increase or decrease according to plan we can adjust and add more plans but story make it every
 * projects 1 story per day". Their choices (buttons):
 *  - Stories on the project pages: one card per project a day, each with its project, so the Project
 *    filter and the calendar show every project's story on its own ("Story – The Cloud");
 *  - the standard plan is loaded by the server once, at the deploy (approver left empty, from the first of
 *    next month); "Load the monthly plan" stays, for a plan that is missing;
 *  - the amount of a plan is the "· N" of its title, set with − / +: no new column.
 */
import { WORKING_WEEKDAYS, type Channel, type CleanPlan, type Section } from './marketing-content.rules';
import { FIRST_POSITIONS, ROLE_SECTIONS, positionOf, roleOfSection, routeFor, type Holders, type Position, type RoleSlot } from './marketing-team.rules';

// ── the categories and their colours ─────────────────────────────────────────────────────────────

export interface CategoryDef { code: string; name: string; color: string }

/** The plan's task types (owner, 2027-01-01: "The plan's task types"), each with its own colour. */
export const PLAN_CATEGORIES: readonly CategoryDef[] = [
  { code: 'stories', name: 'Stories', color: '#C2185B' },
  { code: 'posts', name: 'Posts', color: '#1565C0' },
  { code: 'video', name: 'Video', color: '#7B1FA2' },
  { code: 'group_shares', name: 'Group shares', color: '#2E7D32' },
  { code: 'marketplace', name: 'Marketplace', color: '#8A6A00' },
  { code: 'gmb', name: 'Google My Business', color: '#00695C' },
  { code: 'blog', name: 'Blog', color: '#5D4037' },
  { code: 'pr', name: 'PR / press release', color: '#C62828' },
  { code: 'agency_promo', name: 'Agency promotion', color: '#4F6F00' },
  { code: 'price_list', name: 'Price list', color: '#C43E00' },
  { code: 'construction', name: 'Construction update', color: '#0069A8' },
  { code: 'investment_video', name: 'Investment video', color: '#303F9F' },
  { code: 'newsletter', name: 'Newsletter', color: '#00798A' },
  { code: 'ads', name: 'Ads', color: '#263238' },
];

/** The nine categories from before the plan, for the older items: light colours, dark words. */
export const OLD_CATEGORY_COLORS: Readonly<Record<string, string>> = {
  project: '#BBDEFB', offer: '#FFE0B2', agency: '#C8E6C9', brand: '#E1BEE7', event: '#F8BBD0',
  seasonal: '#FFF59D', testimonial: '#B2DFDB', education: '#D7CCC8', behind: '#CFD8DC',
};

const KNOWN: Record<string, string> = { ...OLD_CATEGORY_COLORS, ...Object.fromEntries(PLAN_CATEGORIES.map((c) => [c.code, c.color])) };
/** For a category the team added in Master Data with no colour of its own: one of these, by its code. */
const SPARE = ['#6A1B9A', '#00838F', '#AD1457', '#558B2F', '#4527A0', '#EF6C00', '#37474F', '#1B5E20'];

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

/** A category's colour: its own in Master Data (metadata.color), else the planner's, else a spare one by its code. */
export function categoryColor(code: string, own?: unknown): string {
  if (isHexColor(own)) return own.toUpperCase();
  if (KNOWN[code]) return KNOWN[code];
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SPARE[h % SPARE.length];
}

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** WCAG relative luminance of a #RRGGBB colour. */
export const luminance = (hex: string) => 0.2126 * lin(channel(hex, 0)) + 0.7152 * lin(channel(hex, 1)) + 0.0722 * lin(channel(hex, 2));
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** The words on a category's colour: white or near-black, whichever reads better. */
export const inkOn = (hex: string) => (contrast(hex, '#FFFFFF') >= contrast(hex, '#1A1A1A') ? '#FFFFFF' : '#1A1A1A');

// ── what goes into each plan ────────────────────────────────────────────────────────────────────

export const MAIN_PAGES = ['Chaithanin', 'Global Top Group'] as const;
export const PROJECTS = [
  'LOVE IT Wongamat Beach', 'LUMINA Luxury Pool Villa', 'City Garden Pattaya', 'City Garden Tropicana', 'City Garden Pratumnak',
  'City Garden Tower', 'The Cloud', 'Paradise Ocean View', 'Olympus City Garden', 'Harmonia City Garden', 'Marina Golden Bay',
] as const;
/** The paid-ads projects: the main budget on the first two during pre-sale. */
export const PAID_PROJECTS = ['LOVE IT Wongamat Beach', 'LUMINA Luxury Pool Villa', 'Marina Golden Bay', 'Harmonia City Garden'] as const;
export const WEBSITES = ['Global Top Group', 'Chaithanin', 'D Deal'] as const;

/** "Every post goes on ALL platforms": Pinterest is the planner's Other. */
const ALL_PLATFORMS: Channel[] = ['facebook', 'instagram', 'tiktok', 'youtube', 'line', 'other'];
const GOLDEN = 'Every post goes on ALL platforms: Facebook, Instagram, TikTok, YouTube, Pinterest, LINE OA + Stories, then the Facebook groups and the GTG Main Line Group.';
const LINKS = 'When it is out, mark it published and paste every link, one per line.';
const WORKING_DAYS = [...WORKING_WEEKDAYS];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

export interface PlanTemplate {
  key: string;
  title: string;
  category: string;
  section: Section;
  /** The position that writes it, and the one that makes its pictures or video (none: the writer does). */
  writer: RoleSlot;
  designer: RoleSlot | null;
  repeat: 'weekly' | 'monthly';
  weekdays: number[];
  monthDay: number | null;
  time: string;
  channels: Channel[];
  approach: 'organic' | 'paid';
  /** The project its cards are for (the Project filter), when it is one project's. */
  project: string | null;
  /** What to make, in the plan's guideline box (the copy box stays for the copy itself). */
  brief: string;
  copyLeadDays: number;
  designLeadDays: number;
  /**
   * How many pieces one card of it is: the "· N" in its title ("Google My Business · 13" is 13 posts),
   * else 1. The Reports count the work done against the plan with it.
   */
  count: number;
}

// "All content planned a month ahead and sent for approval one week in advance": the design, and with
// it the approval request, is due a week before the day it goes out; the copy two days before that
const AHEAD = { copyLeadDays: 9, designLeadDays: 7 };

/** "Google My Business · 13" → 13; a title with no "· N" is one piece. */
export const countOfTitle = (title: string): number => {
  const m = /·\s*(\d+)\s*$/.exec(title.trim());
  return m ? Number(m[1]) : 1;
};

/** The most pieces one card of a plan can be. */
export const MAX_PLAN_COUNT = 50;

/** A title without its "· N": "Google My Business · 13" → "Google My Business". */
export const baseTitle = (title: string): string => title.trim().replace(/\s*·\s*\d+\s*$/, '');

/** The title for an amount (owner, 2027-01-02: "increase or decrease"): "· N" from 2, none for one piece. */
export function titleWithCount(title: string, count: number): string {
  const n = Math.min(MAX_PLAN_COUNT, Math.max(1, Math.round(count)));
  const base = baseTitle(title);
  return n > 1 ? `${base} · ${n}` : base;
}

/** An amount as sent: a whole number from 1 to MAX_PLAN_COUNT, else null. */
export function cleanCount(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_PLAN_COUNT ? n : null;
}

/** "LOVE IT Wongamat Beach" → "love_it_wongamat_beach": the key of its Story plan is "story_" and this. */
export const projectSlug = (project: string): string => project.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** "Story – The Cloud": one card a day for each project page (owner, 2027-01-02). */
const PROJECT_STORIES: Omit<PlanTemplate, 'count'>[] = PROJECTS.map((project) => ({
  key: `story_${projectSlug(project)}`, title: `Story – ${project}`, category: 'stories', section: 'post', writer: 'marketing_manager', designer: null,
  repeat: 'weekly', weekdays: EVERY_DAY, monthDay: null, time: '10:00', channels: ['facebook', 'instagram'], approach: 'organic', project, ...AHEAD,
  brief: `1 Story today on the ${project} page.\n${LINKS}`,
}));

const PLAN_LIST: readonly Omit<PlanTemplate, 'count' | 'project'>[] = [
  // ── Marketing manager ──
  {
    key: 'stories_main', title: 'Stories – main pages · 6', category: 'stories', section: 'post', writer: 'marketing_manager', designer: null,
    repeat: 'weekly', weekdays: EVERY_DAY, monthDay: null, time: '09:00', channels: ['facebook', 'instagram'], approach: 'organic', ...AHEAD,
    brief: `6 Stories today: 3 on each main page (${MAIN_PAGES.join(', ')}).\n${LINKS}`,
  },
  {
    key: 'posts_main', title: 'Posts – main pages · 2', category: 'posts', section: 'post', writer: 'marketing_manager', designer: 'graphic_designer',
    repeat: 'weekly', weekdays: [1, 4], monthDay: null, time: '11:00', channels: ALL_PLATFORMS, approach: 'organic', ...AHEAD,
    brief: `1 post on each main page (${MAIN_PAGES.join(', ')}): 2 a week per page.\n${GOLDEN}\n${LINKS}`,
  },
  {
    key: 'construction', title: 'Construction update', category: 'construction', section: 'post', writer: 'marketing_manager', designer: 'graphic_designer',
    repeat: 'monthly', weekdays: [], monthDay: 15, time: '11:00', channels: ALL_PLATFORMS, approach: 'organic', ...AHEAD,
    brief: `The month's construction progress, on the 15th.\n${GOLDEN}\n${LINKS}`,
  },
  {
    key: 'agency_promo', title: 'Agency promotion', category: 'agency_promo', section: 'post', writer: 'marketing_manager', designer: 'graphic_designer',
    repeat: 'weekly', weekdays: [2], monthDay: null, time: '10:00', channels: [], approach: 'organic', ...AHEAD,
    brief: 'Marketing makes the promotion; Agency Support sends it to the agency groups (WhatsApp, LINE, WeChat, Telegram) every Tuesday and logs it in the CRM.',
  },
  {
    key: 'price_list', title: 'Price list to agencies – sale + rent', category: 'price_list', section: 'post', writer: 'marketing_manager', designer: 'graphic_designer',
    repeat: 'monthly', weekdays: WORKING_DAYS, monthDay: 1, time: '09:00', channels: [], approach: 'organic', ...AHEAD,
    brief: 'Marketing makes the sale and rent price lists; Agency Support sends them to the agencies on the first working day of the month.',
  },
  // ── Video Creation ──
  {
    key: 'video_main', title: 'Video – main pages · 2', category: 'video', section: 'video', writer: 'video_creation', designer: 'video_creation',
    repeat: 'weekly', weekdays: [5], monthDay: null, time: '17:00', channels: ALL_PLATFORMS, approach: 'organic', ...AHEAD,
    brief: `1 video on each main page (${MAIN_PAGES.join(', ')}): 1 a week per page.\n${GOLDEN}\n${LINKS}`,
  },
  {
    key: 'investment_video', title: 'Investment video', category: 'investment_video', section: 'video', writer: 'video_creation', designer: 'video_creation',
    repeat: 'monthly', weekdays: WORKING_DAYS, monthDay: 25, time: '17:00', channels: ALL_PLATFORMS, approach: 'organic', ...AHEAD,
    brief: `The month's investment video, in the last week of the month.\n${GOLDEN}\n${LINKS}`,
  },
  {
    key: 'ad_videos', title: 'New ad videos · 8', category: 'ads', section: 'video', writer: 'video_creation', designer: 'video_creation',
    repeat: 'monthly', weekdays: WORKING_DAYS, monthDay: 1, time: '09:00', channels: [], approach: 'paid', ...AHEAD,
    brief: `2 new ad videos for each paid project (${PAID_PROJECTS.join(', ')}), for the Online analyst to start at the start of the month. Add the videos to this card.`,
  },
  // ── SEO / Website / Email ──
  {
    key: 'gmb', title: 'Google My Business · 13', category: 'gmb', section: 'seo_blog', writer: 'seo_web_email', designer: null,
    repeat: 'weekly', weekdays: [2, 5], monthDay: null, time: '10:00', channels: ['other'], approach: 'organic', ...AHEAD,
    brief: `1 post on each of the 13 Google Business profiles: 2 a week per profile.\n${LINKS}`,
  },
  {
    key: 'blogs', title: 'Blogs · 3', category: 'blog', section: 'seo_blog', writer: 'seo_web_email', designer: null,
    repeat: 'weekly', weekdays: [1, 3, 5], monthDay: null, time: '10:00', channels: ['website'], approach: 'organic', ...AHEAD,
    brief: `1 article on each website (${WEBSITES.join(', ')}): 3 a week per site. Publish it on the main site first, then rewritten copies on the other sites with 1–2 links back. No bought links, no copy-paste.\n${LINKS}`,
  },
  {
    key: 'pr_1', title: 'PR / press release (1 of 2)', category: 'pr', section: 'seo_blog', writer: 'seo_web_email', designer: null,
    repeat: 'monthly', weekdays: [], monthDay: 8, time: '10:00', channels: ['website', 'other'], approach: 'organic', ...AHEAD,
    brief: `The month's first press release, with links back to our sites.\n${LINKS}`,
  },
  {
    key: 'pr_2', title: 'PR / press release (2 of 2)', category: 'pr', section: 'seo_blog', writer: 'seo_web_email', designer: null,
    repeat: 'monthly', weekdays: [], monthDay: 22, time: '10:00', channels: ['website', 'other'], approach: 'organic', ...AHEAD,
    brief: `The month's second press release, with links back to our sites.\n${LINKS}`,
  },
  {
    key: 'newsletter', title: 'Email newsletter – agency + customer', category: 'newsletter', section: 'email', writer: 'seo_web_email', designer: null,
    repeat: 'monthly', weekdays: WORKING_DAYS, monthDay: 3, time: '10:00', channels: ['email'], approach: 'organic', ...AHEAD,
    brief: 'The agency newsletter and the customer newsletter, sent between the 1st and the 5th of the month.',
  },
  // ── Online analyst ──
  {
    key: 'photo_ads', title: 'New photo ads · 12', category: 'ads', section: 'ads', writer: 'online_analyst', designer: 'graphic_designer',
    repeat: 'monthly', weekdays: WORKING_DAYS, monthDay: 1, time: '09:00', channels: ['facebook', 'instagram'], approach: 'paid', ...AHEAD,
    brief: `3 new photo ads for each paid project (${PAID_PROJECTS.join(', ')}), started at the start of the month with the 8 new ad videos. Stop any ad whose cost per lead is 30% above the average or whose click rate is below 1%.\n${LINKS}`,
  },
  {
    key: 'ads_check', title: 'Ads results – month end', category: 'ads', section: 'report', writer: 'online_analyst', designer: null,
    repeat: 'monthly', weekdays: [], monthDay: 31, time: '16:00', channels: [], approach: 'paid', copyLeadDays: 0, designLeadDays: 0,
    brief: `Judge the month's ads for ${PAID_PROJECTS.join(', ')}: cost per lead, click rate, leads. Say which ads stop and which go on.`,
  },
];

/**
 * The GTG plan's repeating tasks, each with its count of pieces: the main pages' Stories, then one Story
 * plan per project, then the rest.
 */
export const MONTHLY_PLAN: readonly PlanTemplate[] = [PLAN_LIST[0], ...PROJECT_STORIES, ...PLAN_LIST.slice(1)]
  .map((t) => ({ project: null, ...t, count: countOfTitle(t.title) }));

/**
 * The template a plan, or a card made from one, comes from, by its title (a plan keeps no template
 * key): a card's title is its plan's title and " · 5 Jan", which is taken off first, and then its
 * amount (" · 8"), which the team may change. Null: not one of the GTG plan's (renamed, or made by hand).
 */
export function templateOfTitle(title: string): PlanTemplate | null {
  const t = baseTitle(title.trim().replace(/\s·\s\d{1,2} [A-Z][a-z]{2,3}$/, '')).toLowerCase();
  return MONTHLY_PLAN.find((p) => baseTitle(p.title).toLowerCase() === t) ?? null;
}

/** The mark of the standard plan's load at the deploy, in the audit log: one, ever. */
export const STANDARD_PLAN_MARK = { entity: 'marketing_standard_plan', entityId: 'gtg-online-marketing-plan-2026' } as const;

/**
 * The standard plan starts sooner (owner, 2027-01-02, on an empty January: "Since you already uploaded
 * the content topics you need to show it nicely professionally here in the Callander so we can see the
 * work status and waht is in the plan. Now there is nothing to see on the Callander"; their choice:
 * "Start tomorrow, 3 Jan"). Once, at the deploy: the standard plans still waiting for 1 February, with
 * no card made, start on 3 January instead (today, if that day has gone by).
 */
export const STANDARD_PLAN_MOVE = { was: '2027-02-01', startsOn: '2027-01-03' } as const;
/** The mark of that move, in the audit log: one, ever. */
export const STANDARD_PLAN_MOVE_MARK = { entity: 'marketing_standard_plan', entityId: 'gtg-online-marketing-plan-2026:start-2027-01-03' } as const;

// ── the plans for today's role holders ─────────────────────────────────────────────────────────

/** Who gets one place of a plan: the position's holder, else the Marketing manager while it is open. */
export interface Placed { userId: string | null; via: 'holder' | 'manager' | 'nobody' | 'you' }

export interface PlannedTemplate {
  template: PlanTemplate;
  /** The positions it goes to now: the one looking after its type of work, and its pictures' one. */
  writerRole: string;
  designerRole: string | null;
  writer: Placed;
  designer: Placed | null;
  /** The plan as the planner saves it, when it can be made (it needs a writer). */
  plan: CleanPlan | null;
}

/**
 * Each template with its people today: a position's holder, or the Marketing manager while it is open
 * (the role slots' rule), or - nobody in either - the person loading it, who hands it on later. The
 * approver chosen for the month goes on every plan but the ones they write themselves.
 */
export function plansFor(
  holders: Holders,
  opts: { startsOn: string; approverId: string | null; loaderId: string; counts?: Readonly<Record<string, number>> },
  positions: readonly Position[] = FIRST_POSITIONS,
): PlannedTemplate[] {
  const place = (role: string): Placed => {
    const r = routeFor(role, holders);
    return r.userId ? { userId: r.userId, via: r.via } : { userId: opts.loaderId, via: 'you' };
  };
  // positions can change (2027-01-01): the writer is whoever looks after its type of work now; the
  // pictures stay with their position, or, once it is retired, go to whoever has its type of work
  const current = (role: RoleSlot): string =>
    (positionOf(positions, role)?.active ? role : roleOfSection(ROLE_SECTIONS[role][0], positions)) ?? role;
  return MONTHLY_PLAN.map((t) => {
    const writerRole = roleOfSection(t.section, positions) ?? current(t.writer);
    const designerRole = t.designer ? current(t.designer) : null;
    const writer = place(writerRole);
    const designer = designerRole ? place(designerRole) : null;
    const approverId = opts.approverId && opts.approverId !== writer.userId ? opts.approverId : null;
    // the amount the team chose: the title says it, and the brief says it is not the plan's own
    const count = cleanCount(opts.counts?.[t.key]) ?? t.count;
    const brief = count === t.count ? t.brief : `How many: ${count} (the plan's standard is ${t.count}).\n${t.brief}`;
    const plan: CleanPlan | null = writer.userId ? {
      title: count === t.count ? t.title : titleWithCount(t.title, count), category: t.category, approach: t.approach, channels: t.channels, project: t.project, section: t.section,
      ownerId: writer.userId,
      // the designer place is kept even when it is the writer's: it is how the pictures move to the
      // Graphic Designer (or the video to Video Creation) once that position is filled
      designerId: designer?.userId ?? null,
      approverId, copyText: '', visualGuide: brief, budgetSatang: null,
      repeat: t.repeat, weekdays: t.weekdays, monthDay: t.monthDay, time: t.time,
      copyLeadDays: t.copyLeadDays, designLeadDays: t.designLeadDays,
      startsOn: opts.startsOn, endsOn: null, active: true,
    } : null;
    return { template: t, writerRole, designerRole, writer, designer, plan };
  });
}

/** How often, in the words the preview shows. */
export function whenText(t: Pick<PlanTemplate, 'repeat' | 'weekdays' | 'monthDay' | 'time'>): string {
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (t.repeat === 'weekly') {
    if (t.weekdays.length === 7) return `Every day at ${t.time}`;
    return `Every ${[...t.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY[d]).join(', ')} at ${t.time}`;
  }
  const working = t.weekdays.length > 0;
  const day = t.monthDay === 31 ? 'the last day' : t.monthDay === 1 && working ? 'the first working day' : `day ${t.monthDay}`;
  return `Every month on ${day}${working && t.monthDay !== 1 ? ' (or the next working day)' : ''} at ${t.time}`;
}

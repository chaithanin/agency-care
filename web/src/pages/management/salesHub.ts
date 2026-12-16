/**
 * Management › Sales Team Tasks: the sales team's other shelves, beside its tasks (owner, 2026-12-15,
 * feedback #13: "Files, Memo SOP, Booking, Marketing materials, Meetings, Announcements, Text
 * templates, Management request").
 *
 * Every section is a module that already exists. It shows the few newest rows of that module's OWN
 * list endpoint - so whose rows they are is that endpoint's rule, unchanged - and opens that module's
 * own page. A section is offered only to whom that page is offered today (`sectionsFor`):
 *
 *   everyone      the page is mounted for every signed-in person (App.tsx, both route trees)
 *   above_sales   the page is mounted in the manager route tree only (App.tsx `isAboveSales`),
 *                 so a seller is never shown a list they cannot open
 *   sales_team    management or the sales team, as the Booking page itself lets them in
 *                 (roleAccess.ts `seesBookings`; owner, 2026-12-16: sellers see Booking here too).
 *                 Whose bookings they read is the server's rule: a seller's own deals only.
 *
 * Plain functions, no React: the API's jest specs run them (api/test/web/sales-hub-sections.spec.ts).
 */
import { isAboveSales, seesBookings, type RoleHolder } from '../../auth/roleAccess';
import { shiftYmd } from '../../utils/today';

export type HubKey =
  | 'files' | 'memo-sop' | 'booking' | 'marketing-materials' | 'meetings' | 'announcements' | 'text-templates' | 'management-request';

export interface HubSection {
  key: HubKey;
  label: string;
  /** the page it opens, and that page's name in the menu */
  to: string;
  page: string;
  who: 'everyone' | 'above_sales' | 'sales_team';
  /** what the rows are, in a line */
  blurb: string;
}

export const HUB_SECTIONS: readonly HubSection[] = [
  { key: 'files', label: 'Files', to: '/management/documents', page: 'Company Documents', who: 'everyone',
    blurb: 'The newest company documents and their files.' },
  { key: 'memo-sop', label: 'Memo SOP', to: '/regulations', page: 'Rules & Regulations', who: 'everyone',
    blurb: 'The newest memos, policies and SOPs addressed to you.' },
  { key: 'booking', label: 'Booking', to: '/bookings', page: 'Booking', who: 'sales_team',
    blurb: 'The newest bookings of the last 90 days: every booking for management, the deals you are on for the sales team.' },
  { key: 'marketing-materials', label: 'Marketing materials', to: '/inventory', page: 'Marketing Materials', who: 'above_sales',
    blurb: 'Marketing materials in stock, the ones running low first.' },
  { key: 'meetings', label: 'Meetings', to: '/management/meetings', page: 'Meetings', who: 'everyone',
    blurb: 'The newest meetings: every meeting for management, the ones you attend for everyone else.' },
  { key: 'announcements', label: 'Announcements', to: '/news', page: 'Company News', who: 'everyone',
    blurb: 'The newest announcements addressed to you.' },
  { key: 'text-templates', label: 'Text templates', to: '/promotion-messages', page: 'Promotion Messages', who: 'everyone',
    blurb: 'The external messages of the newest campaigns, ready to copy.' },
  { key: 'management-request', label: 'Management request', to: '/help-requests', page: 'Help Requests', who: 'everyone',
    blurb: 'The newest requests for help: your own, or every request for those who handle them.' },
];

/** The sections this person may open - never one whose page they cannot already open. */
export function sectionsFor(user: RoleHolder | null | undefined): HubSection[] {
  if (!user) return [];
  return HUB_SECTIONS.filter((s) => s.who === 'everyone'
    || (s.who === 'above_sales' && isAboveSales(user))
    || (s.who === 'sales_team' && seesBookings(user)));
}

/** The section a `?section=` names, if this person may open it. */
export function sectionFrom(key: string | null | undefined, user: RoleHolder | null | undefined): HubSection | null {
  return sectionsFor(user).find((s) => s.key === key) ?? null;
}

/** How many rows a section shows. The rest is one click away, on the module's own page. */
export const HUB_ROWS = 5;

export interface HubRow {
  id: string;
  title: string;
  sub?: string;
  /** a day or an instant, shown as a date */
  when?: string | null;
  time?: string | null;
  chip?: string | null;
  /** where the row opens */
  to: string;
  /** the text a Copy button copies (text templates) */
  copy?: string;
}

type Obj = Record<string, unknown>;
/** The rows of an answer: the answer itself when it is a list, else its `key` field. */
const list = (d: unknown, key?: string): Obj[] => {
  const v = key && d && !Array.isArray(d) ? (d as Obj)[key] : d;
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Obj[]) : [];
};
const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
/** 'closing_assistance' → 'Closing assistance', 'sales_sop' → 'Sales SOP' */
export const words = (key: unknown): string => {
  const t = s(key).replace(/_/g, ' ').trim().replace(/\b(sop|hr|it|pr|kpi)\b/gi, (w) => w.toUpperCase());
  return t ? t[0].toUpperCase() + t.slice(1) : '';
};
const join = (...parts: unknown[]) => parts.map(s).map((p) => p.trim()).filter(Boolean).join(' · ');

/** The query each section sends to its module's list endpoint. `today` is the business day. */
export function sectionRequest(key: HubKey, today: string): { url: string; params?: Record<string, string | number> } {
  switch (key) {
    case 'files': return { url: '/company-documents' };
    case 'memo-sop': return { url: '/regulations' };
    case 'booking': return { url: '/bookings', params: { from: shiftYmd(today, -90) } };
    case 'marketing-materials': return { url: '/inventory/overview' };
    case 'meetings': return { url: '/meetings/feed', params: { pageSize: HUB_ROWS, page: 0 } };
    // the limit is applied before the audience is: ask for more, keep the published ones
    case 'announcements': return { url: '/announcements', params: { limit: 20 } };
    case 'text-templates': return { url: '/promotions', params: { limit: 20 } };
    case 'management-request': return { url: '/help-requests', params: { limit: HUB_ROWS } };
  }
}

/** A module's answer as the section's rows - the newest HUB_ROWS of them. */
export function sectionRows(key: Exclude<HubKey, 'text-templates'>, data: unknown): HubRow[] {
  const take = (rows: HubRow[]) => rows.slice(0, HUB_ROWS);
  switch (key) {
    case 'files':
      return take(list(data, 'rows').map((r) => ({
        id: s(r.id), title: s(r.title), sub: join(words(r.category), r.uploadedByName), when: s(r.uploadedAt) || null,
        to: `/management/documents?open=${encodeURIComponent(s(r.id))}`,
      })));
    case 'memo-sop':
      // a regulation with only a draft has nothing to read yet
      return take(list(data).filter((r) => r.currentVersion != null).map((r) => ({
        id: s(r.id), title: join(r.docNumber, r.title), sub: words(r.category), when: s(r.effectiveDate) || null,
        chip: r.isAcknowledged === false ? 'Not acknowledged' : null,
        to: `/regulations?id=${encodeURIComponent(s(r.id))}`,
      })));
    case 'booking':
      return take(list(data, 'items').map((r) => ({
        id: s(r.id), title: join(r.bookingNo, r.projectDisplay ?? r.projectName, r.unit) || 'Booking',
        sub: join(r.customerName, r.saleName), when: s(r.bookingDate ?? r.createdAt) || null, chip: words(r.status) || null,
        to: '/bookings',
      })));
    case 'marketing-materials': {
      const rows = list(data, 'items');
      const ordered = [...rows.filter((r) => r.low === true), ...rows.filter((r) => r.low !== true)];
      return take(ordered.map((r) => ({
        id: s(r.id), title: join(r.code, r.name), sub: `${Number(r.total) || 0} ${s(r.unit) || 'pcs'} in stock`,
        chip: r.low === true ? 'Low stock' : null, to: '/inventory',
      })));
    }
    case 'meetings':
      return take(list(data, 'rows').map((r) => ({
        id: s(r.id), title: s(r.title) || s(r.typeLabel) || 'Meeting', sub: s(r.typeLabel), when: s(r.meetingDate) || null, time: s(r.startTime) || null,
        to: `/management/meetings/${encodeURIComponent(s(r.id))}`,
      })));
    case 'announcements':
      return take(list(data).filter((r) => r.status === 'published').map((r) => ({
        id: s(r.id), title: s(r.title), sub: join(words(r.category), r.authorName), when: s(r.publishedAt ?? r.createdAt) || null,
        chip: r.isPinned === true ? 'Pinned' : r.isRead === false ? 'New' : null,
        to: `/news?id=${encodeURIComponent(s(r.id))}`,
      })));
    case 'management-request':
      return take(list(data).map((r) => ({
        id: s(r.id), title: s(r.subject) || 'Request', sub: join(r.requestNo, words(r.category), r.requesterName), when: s(r.createdAt) || null,
        chip: words(r.status) || null, to: `/help-requests?id=${encodeURIComponent(s(r.id))}`,
      })));
  }
}

/** How many campaigns' messages Text templates reads: one request each. */
export const TEMPLATE_CAMPAIGNS = 3;

/** The campaigns Text templates reads: the first few the person sees, never one the list did not give. */
export const templateCampaigns = (promotions: unknown): { id: string; title: string }[] =>
  list(promotions, 'items').slice(0, TEMPLATE_CAMPAIGNS).map((p) => ({ id: s(p.id), title: s(p.title) }));

/** Each campaign's external messages as rows, newest first, with the text to copy. */
export function templateRows(campaigns: { id: string; title: string }[], messages: unknown[]): HubRow[] {
  const rows = campaigns.flatMap((c, i) => list(messages[i], 'messages').filter((m) => m.scope === 'external').map((m) => {
    const body = s(m.body);
    const first = body.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
    return {
      id: s(m.id), title: s(m.title) || (first.length > 80 ? `${first.slice(0, 79)}…` : first) || 'Message',
      sub: c.title, when: s(m.updatedAt ?? m.createdAt) || null, to: '/promotion-messages', copy: body,
    };
  }));
  return rows.sort((a, b) => s(b.when).localeCompare(s(a.when))).slice(0, HUB_ROWS);
}

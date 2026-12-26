// Shared Agency timeline event model + English label mapping (used by dialogs and the full history view)
import { queryWords, textMatches, type SearchValue } from './textMatch';

export interface TimelineEvent {
  type: string; date: string; actor?: string; description?: string; metadata?: any;
  /** Not happened yet - the server answers these under `upcoming`, apart from the history. */
  upcoming?: boolean;
  /**
   * Where it came into the system and what was keyed in (owner, 2026-12-26; api
   * agency/timeline-facts.rules.ts). Shown by components/ActivityFacts; a fact the entry's line
   * already says is left out there (`factsNotShown`).
   */
  from?: string | null;
  facts?: { label: string; value: string }[];
}

const VISIT_STATUS_EN: Record<string, string> = {
  done: 'Completed', cancelled: 'Cancelled', pending: 'Pending',
  on_route: 'On route', waiting_confirmation: 'Awaiting confirmation', postponed: 'Postponed',
  rescheduled: 'Rescheduled',
};
const MARK_STATUS_EN: Record<string, string> = { done: 'Done', planned: 'Planned', cancelled: 'Cancelled' };
const PROMO_TYPE_EN: Record<string, string> = {
  cash_bonus: 'Cash bonus', additional_commission: 'Extra commission',
  fixed_commission: 'Fixed commission', cash_back: 'Cash back',
  special_unit: 'Special unit', marketing_support: 'Marketing support', custom: 'Custom',
};
const OV_PURPOSE_EN: Record<string, string> = {
  walk_in: 'Walk-in', appointment: 'Appointment', payment: 'Payment',
  document: 'Document signing', inspection: 'Follow-up', other: 'Other',
};

// A stable colour + English label per timeline event type
export function eventLabel(e: TimelineEvent): { title: string; detail: string; color: string } {
  const m = e.metadata ?? {};
  switch (e.type) {
    case 'created':
      return { title: 'Agency created', detail: 'Added to the system', color: '#2e7d32' };
    case 'updated':
      return { title: 'Profile updated', detail: Array.isArray(m.changes) && m.changes.length ? `Changed: ${m.changes.join(', ')}` : 'Details edited', color: '#0288d1' };
    case 'assigned':
      return { title: 'Seller assigned', detail: e.actor && e.actor !== 'System' ? e.actor : 'Responsibility updated', color: '#7b1fa2' };
    case 'visit': {
      // `kindLabel` (2026-12-12) says what the plan was - "Call Agency", "Text Agency", "Call" for a
      // Matrix C - so a call no longer reads as a site visit. Older answers carry only `reportType`.
      const named = m.kindLabel ?? m.reportType;
      const bits = [VISIT_STATUS_EN[m.status] ?? m.status];
      bits.push(named ?? (m.visitType === 'agency_brings_client' ? 'Agency brought client' : 'Site visit'));
      if (m.newLeads) bits.push(`${m.newLeads} lead(s)`);
      if (m.duration) bits.push(`${m.duration} min on site`);
      const color = m.kind === 'call' ? '#6a1b9a' : m.kind === 'text' || m.kind === 'line' ? '#2e7d32' : '#1565c0';
      return { title: `${named ?? 'Visit'} — ${VISIT_STATUS_EN[m.status] ?? m.status}`, detail: [m.summary, bits.filter(Boolean).join(' · ')].filter(Boolean).join(' — '), color };
    }
    case 'customer_report':
      // A note or conversation on one of the agency's customers - the deal's "Last report".
      return {
        title: `Note on the customer${m.leadName ? ` · ${m.leadName}` : ''}`,
        detail: [m.text, [m.project, m.unit && `Unit ${m.unit}`].filter(Boolean).join(' · ')].filter(Boolean).join(' — '),
        color: '#0d47a1',
      };
    case 'phone_call':
      return {
        title: m.title ?? 'Phone call',
        detail: [m.contactName ?? m.customer, m.summary, m.followUp && `Follow up: ${m.followUp}`].filter(Boolean).join(' · '),
        color: '#6a1b9a',
      };
    case 'agency_note':
      return { title: 'Note on the agency', detail: m.text ?? '', color: '#c62828' };
    case 'deal_followup':
      return {
        title: m.title ?? 'Follow-up on a deal',
        detail: [m.note, [m.customer, m.project, m.unit && `Unit ${m.unit}`].filter(Boolean).join(' · ')].filter(Boolean).join(' — '),
        color: '#ef6c00',
      };
    case 'matrix':
      return {
        title: `Matrix ${m.letter ?? ''} · ${m.markLabel ?? 'tick'}`.replace('  ', ' '),
        detail: [
          m.note, m.purpose && `Purpose: ${m.purpose}`, m.customer && `Customer: ${m.customer}`, m.reason && `Reason: ${m.reason}`,
          MARK_STATUS_EN[m.status] ?? m.status,
        ].filter(Boolean).join(' · '),
        color: '#455a64',
      };
    case 'appointment':
      return { title: `Appointment [${m.status ?? ''}]`, detail: [m.apptType, m.purpose, m.customerName].filter(Boolean).join(' · '), color: '#3949ab' };
    case 'conversation':
      return { title: `Conversation${m.topic ? ' · ' + m.topic : ''}`, detail: [m.result, m.nextAction && `Next: ${m.nextAction}`, m.editCount ? `edited ${m.editCount}×` : ''].filter(Boolean).join(' · '), color: '#00838f' };
    case 'followup':
      return { title: `Follow-up [${m.status ?? ''}]`, detail: [m.title, m.dueDate && `due ${new Date(m.dueDate).toLocaleDateString()}`].filter(Boolean).join(' · '), color: '#8e24aa' };
    case 'task':
      return { title: `Task [${m.status ?? ''}]`, detail: [m.title, m.tag].filter(Boolean).join(' · '), color: '#5d4037' };
    case 'lead':
      // `fromVenio` marks a lead carried over from Venio. They were always on this timeline; they
      // just did not say so.
      return { title: `Lead${m.primaryType ? ' · ' + m.primaryType : ''}${m.fromVenio ? ' · from Venio' : ''}`, detail: [m.name, m.venioDealNo && `Venio ${m.venioDealNo}`, m.dealStages?.length && m.dealStages.join(', ')].filter(Boolean).join(' · '), color: '#c2185b' };
    case 'booking':
      return { title: `Booking [${m.status ?? ''}]`, detail: [m.project, m.unit && `Unit ${m.unit}`, m.customer && `Customer ${m.customer}`].filter(Boolean).join(' · '), color: '#ed6c02' };
    case 'deposit':
      return { title: `Deposit [${m.status ?? ''}]`, detail: [`THB ${Number(m.amount || 0).toLocaleString()}`, m.method].filter(Boolean).join(' · '), color: '#2e7d32' };
    case 'promotion': {
      // FR15 - what it is, where it stands, and whether anything is attached, in one line.
      const bits = [
        PROMO_TYPE_EN[m.promotionType] ?? m.promotionType,
        Array.isArray(m.offers) && m.offers.length ? m.offers.join(' + ') : null,
        m.published ? null : 'not published yet',
        m.attachmentCount ? `${m.attachmentCount} file(s)` : null,
      ].filter(Boolean);
      return {
        title: `Promotion ${m.promotionNumber ?? ''}`.trim(),
        detail: [m.title, bits.join(' · ')].filter(Boolean).join(' - '),
        color: '#d81b60',
      };
    }
    case 'venio_deal':
      // Says which date the entry sits on. A Venio deal has no date of its own except the
      // expected close; without one it is placed on the day it was synced, and reading that as
      // "the day the deal happened" would be wrong.
      return {
        title: `Venio deal${m.stage ? ' \u00b7 ' + m.stage : ''}`,
        detail: [
          m.dealNo, m.name, Number(m.value) > 0 ? `THB ${Number(m.value).toLocaleString()}` : '',
          m.dateBasis === 'expected_close' ? 'dated by expected close' : 'dated by sync \u2014 Venio sent no deal date',
        ].filter(Boolean).join(' \u00b7 '),
        color: '#6d4c41',
      };
    case 'photo':
      return {
        title: `${m.photoCount ?? 0} ${Number(m.photoCount) === 1 ? 'photo' : 'photos'}`,
        detail: [m.leadName, 'from the customer record'].filter(Boolean).join(' \u00b7 '),
        color: '#546e7a',
      };
    case 'office_visit':
      return { title: 'Office visit', detail: [OV_PURPOSE_EN[m.purpose] ?? m.purpose, m.customerName, m.photoCount ? `${m.photoCount} photo(s)` : ''].filter(Boolean).join(' · '), color: '#00897b' };
    default:
      return { title: e.type, detail: e.description ?? '', color: '#616161' };
  }
}

/**
 * Where a timeline entry opens, or null when it has nowhere to go (FR14).
 *
 * The acceptance is "opening the same visit from calendar, feed or agency history displays the
 * same record", and agency history was the one of the three that could not open anything at all -
 * every entry was inert. The ids were already in the payload (`metadata.planId`,
 * `metadata.visitId`); nothing used them.
 *
 * It returns a route, not a handler, so every caller reaches the SAME record by the same path:
 * `/visits/:id` is the shared detail view the calendar, My Day, Plans, Matrix and the report list
 * all already use.
 *
 * Only the two visit kinds resolve today. The rest return null on purpose and render as they
 * always have - a link that goes nowhere is worse than no link, because it reads as a broken page
 * rather than as an entry with no detail view.
 */
export function eventHref(e: TimelineEvent): string | null {
  const m = e.metadata ?? {};
  const id = (v: unknown) => {
    const s = String(v ?? '').trim();
    return s.length ? s : null;
  };
  switch (e.type) {
    case 'visit': {
      const planId = id(m.planId);
      return planId ? `/visits/${encodeURIComponent(planId)}` : null;
    }
    case 'office_visit': {
      // Office visits have no route of their own; the list page opens one from `?open=`.
      const visitId = id(m.visitId);
      return visitId ? `/office-visits?open=${encodeURIComponent(visitId)}` : null;
    }
    case 'photo':
    case 'customer_report': {
      // The customer record the pictures or the note belong to.
      const leadId = id(m.leadId);
      return leadId ? `/customers/${encodeURIComponent(leadId)}` : null;
    }
    case 'promotion': {
      // FR15 - the issued promotion, where its own attachments already work.
      const promotionId = id(m.promotionId);
      return promotionId ? `/agency-care/promotions/${encodeURIComponent(promotionId)}` : null;
    }
    default:
      return null;
  }
}

/** What the Update button on one of the seller's own plans says, and where it opens. */
export interface PlanUpdate { href: string; label: string; overdue: boolean }

/**
 * The Update button on the seller's own plans in an agency's History (owner, 2026-12-26: "this page
 * need to be easely for seller so they can update their activities from here"; the owner chose an
 * Update button on the seller's own open or overdue plans).
 *
 * Only a plan (`visit`) whose seller is the person looking (`authorEmployeeId`), and only while it
 * still asks for something:
 *  - open (any status but done and cancelled - a postponed or rescheduled plan still wants a date):
 *    "Update", marked overdue once its day has passed;
 *  - done with nothing written on it (`summary` is everything the seller wrote, the server's
 *    planWritten): "Write the report", overdue by being done.
 * It opens the plan's own page with `?update=1`, which takes it straight to the step it needs
 * (VisitDetailPage): the check-in, the call or text, or the report.
 */
export function planUpdateOf(e: TimelineEvent, myEmployeeId: string | null | undefined, today: string): PlanUpdate | null {
  if (e.type !== 'visit' || !myEmployeeId) return null;
  const m = e.metadata ?? {};
  if (!m.authorEmployeeId || m.authorEmployeeId !== myEmployeeId) return null;
  const href = eventHref(e);
  if (!href) return null;
  const to = `${href}?update=1`;
  if (m.status === 'cancelled') return null;
  if (m.status === 'done') {
    return String(m.summary ?? '').trim() ? null : { href: to, label: 'Write the report', overdue: true };
  }
  const day = String(e.date ?? '').slice(0, 10); // a plan's day, kept at UTC midnight
  return { href: to, label: 'Update', overdue: /^\d{4}-\d{2}-\d{2}$/.test(day) && day < today };
}

/**
 * The mark on an entry about another seller's customer (owner, 2026-12-10; api timeline-sight.rules):
 * the server keeps the entry and leaves out its phone, note, photos and link. The server's own words
 * when it sent them, else the Customers brought tab's.
 */
export const maskedLabelOf = (e: TimelineEvent): string =>
  String(e.metadata?.maskedLabel ?? '').trim() || "Another seller's customer";

/**
 * What the seller SAID they were going for, versus what they reported doing (FR14).
 *
 * `plannedPurpose` is set at the Plan stage before leaving; `purposes` comes from the report
 * afterwards. A visit with no report yet has the first and not the second, which is exactly the
 * case the timeline used to render as a visit with no purpose at all.
 */
export function plannedVsActual(e: TimelineEvent): { planned: string[]; actual: string[] } {
  const m = e.metadata ?? {};
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []);
  return { planned: list(m.plannedPurpose), actual: list(m.purposes) };
}

// Filter options for the Agency History view
export const TIMELINE_TYPES: { key: string; label: string }[] = [
  { key: 'created', label: 'Created' },
  { key: 'updated', label: 'Profile edit' },
  { key: 'assigned', label: 'Assignment' },
  // Every plan: a visit, a call, a text ... each labelled by what it was (2026-12-12).
  { key: 'visit', label: 'Visit / Call / Text' },
  // What sellers did and wrote around the agency (manager, 2026-12-12).
  { key: 'customer_report', label: 'Customer report' },
  { key: 'phone_call', label: 'Phone call' },
  { key: 'agency_note', label: 'Note' },
  { key: 'deal_followup', label: 'Deal follow-up' },
  { key: 'matrix', label: 'Matrix' },
  { key: 'appointment', label: 'Appointment' },
  { key: 'conversation', label: 'Conversation' },
  { key: 'followup', label: 'Follow-up' },
  { key: 'task', label: 'Task' },
  { key: 'lead', label: 'Lead' },
  { key: 'booking', label: 'Booking' },
  { key: 'deposit', label: 'Deposit' },
  { key: 'office_visit', label: 'Office visit' },
  { key: 'promotion', label: 'Promotion' },
  // Owner, 2026-11-17. The only Venio data held here is the deal table; and the photos kept on
  // the leads of this agency, which the history named the lead for and never showed.
  { key: 'venio_deal', label: 'Venio deal' },
  { key: 'photo', label: 'Photos' },
];

/**
 * Everything a timeline entry says, as text to search (owner, 2026-11-30: "search the activities
 * inside the agency data").
 *
 * What is ON SCREEN first - the title and detail line, the kind's label, the person - then the
 * words the entry carries in its metadata: project, unit, customer, booking and deal numbers,
 * summaries, notes, topics, participants, file names. Ids and photo urls are left out on purpose:
 * a short word would match some random id and an entry would turn up for no visible reason.
 */
const NOT_SEARCHED = /^(id|url|photos|privatePhotos)$|Id$|Url$/;

export function timelineSearchFields(e: TimelineEvent): SearchValue[] {
  const { title, detail } = eventLabel(e);
  const kind = TIMELINE_TYPES.find((t) => t.key === e.type)?.label;
  const out: SearchValue[] = [title, detail, kind, e.description, e.actor, e.from];
  for (const f of e.facts ?? []) out.push(`${f.label} ${f.value}`);
  const m = (e.metadata ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(m)) {
    if (NOT_SEARCHED.test(k)) continue;
    if (typeof v === 'string' || typeof v === 'number') out.push(v);
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string' || typeof x === 'number') out.push(x);
  }
  return out;
}

/**
 * The entries a search keeps - every word must match, the rule every search box here uses.
 *
 * Applied to the list the server already sent, and that is the whole list: `GET
 * /agencies/:id/timeline` is not paged. It reads the newest rows of each source (50 bookings, 100
 * visits ...), merges them and returns all of it, and its own date, type, responsible and project
 * filters run over that same merged set. Searching on the server would search the same rows, one
 * round trip of thirteen queries per word typed later.
 */
export function filterTimelineEvents(events: TimelineEvent[], query: string): TimelineEvent[] {
  if (!queryWords(query).length) return events;
  return events.filter((e) => textMatches(timelineSearchFields(e), query));
}

/**
 * Who an entry is by, for their face: the ids the server sends (`authorEmployeeId`, `authorUserId`)
 * and the name shown. `staffPhotoFor` takes an id first and the name only when there is no id.
 */
export function timelineAuthor(e: TimelineEvent): { name: string; employeeId?: string; userId?: string } | null {
  const name = (e.actor ?? '').trim();
  if (!name || name === 'System') return null;
  const m = e.metadata ?? {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return { name, employeeId: str(m.authorEmployeeId), userId: str(m.authorUserId) };
}

/** "3 upcoming plans" - the heading of the collapsed Upcoming section. */
export function upcomingHeading(n: number): string {
  return `${n.toLocaleString('en-US')} upcoming ${n === 1 ? 'plan' : 'plans'}`;
}

/**
 * The history and the Upcoming entries as one list, newest first - what `/agencies/:id/timeline`
 * answered before Upcoming was kept apart (2026-12-12). For the dialogs that list everything in one
 * column (the agency list's History, the Reports page's agency dialogs), so they still show the
 * plans ahead, at the top as they always were.
 */
export function withUpcoming<T extends { date: string } = TimelineEvent>(
  data: { events?: unknown; upcoming?: unknown } | null | undefined,
): T[] {
  const list = (v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const time = (e: T) => { const t = new Date(e.date).getTime(); return Number.isNaN(t) ? 0 : t; };
  return [...list(data?.upcoming), ...list(data?.events)].sort((a, b) => time(b) - time(a));
}

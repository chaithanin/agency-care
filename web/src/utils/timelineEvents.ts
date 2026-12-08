// Shared Agency timeline event model + English label mapping (used by dialogs and the full history view)
import { queryWords, textMatches, type SearchValue } from './textMatch';

export interface TimelineEvent { type: string; date: string; actor?: string; description?: string; metadata?: any }

const VISIT_STATUS_EN: Record<string, string> = {
  done: 'Completed', cancelled: 'Cancelled', pending: 'Pending',
  on_route: 'On route', waiting_confirmation: 'Awaiting confirmation', postponed: 'Postponed',
};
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
      const bits = [VISIT_STATUS_EN[m.status] ?? m.status];
      bits.push(m.reportType ?? (m.visitType === 'agency_brings_client' ? 'Agency brought client' : 'Site visit'));
      if (m.newLeads) bits.push(`${m.newLeads} lead(s)`);
      if (m.duration) bits.push(`${m.duration} min on site`);
      return { title: `${m.reportType ?? 'Visit'} — ${VISIT_STATUS_EN[m.status] ?? m.status}`, detail: [m.summary, bits.filter(Boolean).join(' · ')].filter(Boolean).join(' — '), color: '#1565c0' };
    }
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
    case 'photo': {
      // The customer record the pictures belong to, where they can be added to and removed.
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
  { key: 'visit', label: 'Site visit' },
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
  const out: SearchValue[] = [title, detail, kind, e.description, e.actor];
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

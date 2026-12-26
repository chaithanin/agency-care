/**
 * What an entry in an agency's History says about itself beyond its line: where it came into the
 * system and what was keyed in.
 *
 * The owner (2026-12-26), first about the Home feed: "in every activities everywhere ... we need to
 * show what is the activities data information key in ... and activities descriptions so we can know
 * what is this activities ... its coming to the system from which page". The Home feed went first
 * (home/feed-facts.rules.ts); the owner chose "Home feed now, rest next", and this is the History, on
 * the same rules:
 *
 *   from    the page it was keyed in on, in the menu's words, or an import, or respond.io.
 *           Null when nothing says: an assignment and a conversation log can come from several pages.
 *   facts   the fields keyed in, as label and value, the empty ones out. The pages leave out a fact
 *           whose value the entry's line already says (web components/ActivityFacts factsNotShown).
 *
 * Read from the entry's own metadata, after another seller's customer has been masked
 * (timeline-sight.rules): what the mask holds back is null there, so it cannot come back as a fact.
 * The owner chose (2026-12-26) to keep chats as counts, so no words of a chat are read here.
 *
 * This module imports nothing from the database so a test can load it directly.
 */
import {
  PAGE, bookingFacts, changeFacts, factValue, factsOf, feedFrom, isBlank, leadFacts,
  type FeedFact,
} from '../home/feed-facts.rules';

export type { FeedFact };

export interface TimelineDetailsSource {
  type: string;
  actor?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  from?: string | null;
  facts?: FeedFact[];
}

/** A key as words: "agencyType" → "Agency type". */
export function keyWords(k: string): string {
  return k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

/** How a plan or a follow-up was done, as people say it. */
const CHANNEL_WORDS: Record<string, string> = {
  call: 'Call', phone: 'Call', line: 'LINE', whatsapp: 'WhatsApp', wechat: 'WeChat', sms: 'SMS', text: 'Text',
  email: 'E-mail', meet: 'Meeting', meeting: 'Meeting', visit: 'Visit', video: 'Video call', other: 'Other',
};

export function channelWords(v: unknown): string | null {
  if (isBlank(v)) return null;
  const s = String(v).trim();
  return CHANNEL_WORDS[s.toLowerCase()] ?? keyWords(s);
}

const str = (v: unknown): string | null => (isBlank(v) ? null : String(v).trim());

/** "2026-12-01 → 2026-12-31", a promotion's run; one end when only one is set. */
function period(start: unknown, end: unknown): string | null {
  const a = isBlank(start) ? '' : factValue(start instanceof Date ? start : String(start));
  const b = isBlank(end) ? '' : factValue(end instanceof Date ? end : String(end));
  if (a && b) return `${a} → ${b}`;
  return a ? `from ${a}` : b ? `until ${b}` : null;
}

/**
 * Where the entry came in. `respondIo`: false while respond.io is hidden (common/feature-flags.ts),
 * when its entries say the page they landed on.
 */
export function timelineFrom(e: TimelineDetailsSource, respondIo = true): string | null {
  const m = (e.metadata ?? {}) as Record<string, unknown>;
  switch (e.type) {
    case 'created':
    case 'updated':
      return PAGE.agencies;
    case 'visit':
      return PAGE.plan;
    case 'customer_report':
      return feedFrom(
        { kind: 'record', recordKind: String(m.recordKind ?? 'conversation'), marks: { followUpReport: m.recordOrigin === 'follow_up_report', imported: m.recordOrigin === 'import' } },
        { actor: e.actor, text: str(m.text), respondIo },
      );
    case 'phone_call':
      return 'Call Log';
    case 'agency_note':
      return `${PAGE.agencies} › Note`;
    case 'deal_followup':
      return 'Leads › Follow-up';
    case 'matrix':
      return PAGE.matrix;
    case 'appointment':
      return PAGE.calendar;
    case 'followup':
      return `${PAGE.plan} › Follow-up`;
    case 'task':
      return feedFrom({ kind: 'task', sourceType: str(m.sourceType), type: str(m.taskType) });
    case 'lead':
      return feedFrom({ kind: 'audit', entity: 'customer_lead' }, { dataSource: str(m.dataSource), onlineChannel: str(m.onlineChannel), respondIo });
    case 'booking':
      return feedFrom({ kind: 'booking', dataSource: str(m.dataSource) }, { actor: e.actor, respondIo });
    case 'deposit':
      return PAGE.deposits;
    case 'office_visit':
      return PAGE.officeVisits;
    case 'promotion':
      return 'Agency Promotions';
    case 'venio_deal':
      return 'Import from Venio';
    case 'photo':
      return `${PAGE.customer} › Photo report`;
    default:
      // assigned, conversation: more than one page writes them, and the row does not say which
      return null;
  }
}

/** What was keyed in on the entry, beyond its title. */
export function timelineFacts(e: TimelineDetailsSource): FeedFact[] {
  const m = (e.metadata ?? {}) as Record<string, unknown>;
  switch (e.type) {
    case 'updated': {
      // the changed fields' names; a few rows carry a sentence there instead ("approvalStatus: a → b")
      const changes = (Array.isArray(m.changes) ? m.changes : []).filter((c): c is string => typeof c === 'string' && /^[A-Za-z_]\w*$/.test(c));
      const before = (m.before && typeof m.before === 'object' ? m.before : {}) as Record<string, unknown>;
      const after = (m.after && typeof m.after === 'object' ? m.after : {}) as Record<string, unknown>;
      return changeFacts(changes, before, after, keyWords, factValue, 4);
    }
    case 'visit':
      return factsOf([
        ['Time', m.planTime], ['Channel', channelWords(m.communicationType)],
        ['Planned', m.plannedPurpose], ['Reported', m.purposes], ['Interest', m.interestLevel],
        ['New leads', Number(m.newLeads) > 0 ? m.newLeads : null],
        ['Duration', isBlank(m.duration) ? null : `${factValue(m.duration)} min`],
        ['With', m.participants],
      ], 8);
    case 'customer_report':
      // the note's own fields, read where the record was (timeline-activity.rules customerReportEvents)
      return Array.isArray(e.facts) ? e.facts : [];
    case 'phone_call':
      return factsOf([['Follow up', m.followUp]]);
    case 'deal_followup':
      return factsOf([['With', m.withWhom], ['Channel', channelWords(m.channel)], ['Project', m.project], ['Unit', m.unit]]);
    case 'matrix':
      return factsOf([['Purpose', m.purpose], ['Customer', m.customer], ['Reason', m.reason]]);
    case 'appointment':
      return factsOf([['Type', m.apptType], ['Purpose', m.purpose], ['Customer', m.customerName], ['Project', m.project]]);
    case 'conversation':
      return factsOf([['Result', m.result], ['Next step', m.nextAction]]);
    case 'followup':
      return factsOf([['Due', m.dueDate], ['Detail', m.detail]]);
    case 'task':
      return factsOf([['Due', m.dueDate], ['Priority', m.priority === 'medium' ? null : m.priority]]);
    case 'lead':
      // a masked lead's phone is null here already (timeline-sight.rules)
      return leadFacts({
        phone: str(m.phone), qualProject: str(m.qualProject), interestedIn: str(m.interestedIn),
        source: str(m.source), onlineChannel: str(m.onlineChannel), nationality: str(m.nationality),
      });
    case 'booking':
      // the project, unit and customer are in the entry's line; the phone is the deal's to show
      return bookingFacts({
        projectName: str(m.project), unit: str(m.unit), customerName: str(m.customer),
        dealType: str(m.dealType), sellingPrice: m.sellingPrice as number | null, rentMonthly: m.rentMonthly as number | null,
        rentMonths: m.rentMonths as number | null, viewingDate: str(m.viewingDate), dealName: str(m.dealName), note: str(m.note),
      }, ['project', 'customer', 'phone']);
    case 'office_visit':
      // a masked visit's note and result are null here already
      return factsOf([['Project', m.project], ['Note', m.note], ['Result', m.result]]);
    case 'promotion':
      return factsOf([['Status', m.status], ['Runs', period(m.startDate, m.endDate)]]);
    default:
      return [];
  }
}

/** The entry with `from` and `facts`; no `facts` key when there are none, so the answer stays small. */
export function withTimelineDetails<T extends TimelineDetailsSource>(e: T, respondIo = true): T {
  const facts = timelineFacts(e);
  const { facts: _old, ...rest } = e;
  void _old;
  return { ...rest, from: timelineFrom(e, respondIo), ...(facts.length ? { facts } : {}) } as T;
}

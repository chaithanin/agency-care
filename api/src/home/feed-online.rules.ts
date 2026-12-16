/**
 * Home feed, "Online leads" (owner, 2026-12-15): what happened with the online leads on Zoho,
 * respond.io, Facebook, WhatsApp and Instagram. None of these were sources of the feed.
 *
 * Read only from what is already stored here; nothing calls Zoho, Meta or respond.io:
 *
 *   a new lead       an online lead that came from one of the five, at the moment the customer reached
 *                    out (online-queue.rules ARRIVED_SQL); a Lead Ads form adds its form and campaign
 *   Zoho             the calls, meetings, tasks and notes the Zoho sync copied (`zoho_activities`)
 *   a chat           Facebook, Instagram and WhatsApp, from the Unified Inbox's own copy of the
 *                    messages; one card a conversation a day
 *   respond.io       respond.io's messages, one card a contact a channel a day
 *
 * Who sees what: only online leads, and of those only the leads in the viewer's sight
 * (common/customer-sight.ts, the customer list's rule: a seller their own, a team leader their team's).
 * respond.io is a managers' feature (respondio.controller.ts) and is left out for anybody else, and
 * for everybody while it is hidden. A chat card says that people wrote, how many times and who answered,
 * never the words: the conversation is on the customer page, for whom it is open.
 */
import { BUSINESS_TIME_ZONE } from '../common/day-range';
import { ORIGINS, originOf } from '../customer-lead/origin.rules';
import { excerpt } from '../online-sale/last-contact';
import { ARRIVED_SQL, ONLINE_SQL, Params, RESPONDIO_ORIGIN, RESPONDIO_SOURCE, utc } from '../online-sale/online-queue.rules';
import { sourceText } from '../respondio/respondio-channel.rules';

export const ONLINE_SOURCES = ['zoho', 'facebook', 'instagram', 'whatsapp', 'respondio'] as const;
export type OnlineSource = (typeof ONLINE_SOURCES)[number];
export const ONLINE_SOURCE_LABEL: Record<OnlineSource, string> = {
  zoho: 'Zoho', facebook: 'Facebook', instagram: 'Instagram', whatsapp: 'WhatsApp', respondio: 'respond.io',
};
/** The channels whose chats the Unified Inbox keeps. */
const CHAT_CHANNELS: readonly OnlineSource[] = ['whatsapp', 'facebook', 'instagram'];

/** With no dates asked, the last thirty days. */
export const ONLINE_DEFAULT_DAYS = 30;

/** Which of the five a lead came from; null for any other way in. */
export function onlineSourceOf(dataSource: string | null | undefined, onlineChannel: string | null | undefined): OnlineSource | null {
  if (dataSource === RESPONDIO_SOURCE) return 'respondio';
  switch (originOf(dataSource, onlineChannel)) {
    case 'zoho': return 'zoho';
    case 'fb_lead_ads': case 'fb_message': return 'facebook';
    case 'ig_lead_ads': case 'ig_message': return 'instagram';
    case 'whatsapp': return 'whatsapp';
    default: return null;
  }
}

/**
 * The sources this viewer reads: the one asked for, or all five. respond.io only for a manager, and
 * only while it is shown. `undefined` = a source nobody knows (the caller refuses it).
 */
export function onlineSourcesFor(asked: string | null | undefined, opts: { respondIo: boolean }): OnlineSource[] | undefined {
  const mine = ONLINE_SOURCES.filter((s) => s !== 'respondio' || opts.respondIo);
  const a = (asked ?? '').trim().toLowerCase();
  if (!a || a === 'all') return mine;
  if (!(ONLINE_SOURCES as readonly string[]).includes(a)) return undefined;
  return mine.filter((s) => s === a);
}

/** The leads of a source, as the customer list's origin filter reads them (customer-lead/origin.rules originWhere). */
function arrivedFrom(sources: readonly OnlineSource[]): string {
  const or = sources.map((s) => {
    switch (s) {
      case 'zoho': return `l."data_source" = 'zoho_import'`;
      case 'facebook': return `(l."data_source" IN ('meta_lead_ads', 'meta_message') AND COALESCE(l."online_channel", '') <> 'instagram')`;
      case 'instagram': return `(l."data_source" IN ('meta_lead_ads', 'meta_message') AND l."online_channel" = 'instagram')`;
      case 'whatsapp': return `l."data_source" = 'meta_whatsapp'`;
      case 'respondio': return `l."data_source" = '${RESPONDIO_SOURCE}'`;
    }
  });
  return `(${or.join(' OR ')})`;
}

/** A plain-UTC timestamp's Bangkok day (the columns hold UTC without a zone). */
const dayOf = (plainUtc: string) => `((${plainUtc} AT TIME ZONE 'UTC') AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`;

export interface OnlineFeedQuery {
  from: Date;
  /** Exclusive. */
  to: Date;
  /** The leads in the viewer's sight; null = every lead (a manager). */
  leadIds: string[] | null;
  /** One person's leads: theirs as a seller or a closer (customer-sight.ts leadSightWhere). */
  person: { employeeId: string; userId: string } | null;
  sources: readonly OnlineSource[];
  /** Most cards; each source reads no more than this either. */
  take: number;
}

export interface OnlineRow {
  src: 'arrived' | 'zoho' | 'chat' | 'respondio';
  at: Date;
  lead_id: string;
  lead_name: string | null;
  /** arrived: data_source; zoho: module; chat: channel; respondio: the channel's source. */
  a: string | null;
  /** arrived: online_channel; zoho: kind; respondio: the channel's name. */
  b: string | null;
  /** zoho: the Zoho owner; chat: who answered. */
  by_name: string | null;
  title: string | null;
  body: string | null;
  status: string | null;
  ins: number | null;
  outs: number | null;
  ref: string;
}

/**
 * ONE statement for the page: each source newest first and capped, then the newest of all. Every
 * source joins the lead, so the online and sight rules are said once, the same for all of them.
 * `null` when there is nothing this viewer may read.
 */
export function onlineFeedSql(q: OnlineFeedQuery): { sql: string; params: unknown[] } | null {
  if (!q.sources.length || (q.leadIds && !q.leadIds.length)) return null;
  const p = new Params();
  const take = Math.max(1, Math.min(500, Math.floor(q.take) || 40));
  // timestamptz columns (zoho, the inbox) are compared as they are, so their indexes serve;
  // the plain-UTC ones (leads, respond.io) with the moment as plain UTC
  const fromTz = `${p.add(q.from)}::timestamptz`;
  const toTz = `${p.add(q.to)}::timestamptz`;
  const fromUtc = p.time(q.from);
  const toUtc = p.time(q.to);
  const lead = [ONLINE_SQL];
  if (q.leadIds) lead.push(`l."id" = ANY (${p.add(q.leadIds)}::text[])`);
  if (q.person) {
    lead.push(`(${p.add(q.person.employeeId)} = ANY (l."owner_ids") OR l."closer_ids" && ${p.add([q.person.employeeId, q.person.userId])}::text[])`);
  }
  const leadSql = lead.join(' AND ');
  const parts: string[] = [];

  parts.push(`(SELECT 'arrived'::text AS src, ${ARRIVED_SQL} AS at, l."id" AS lead_id, l."data_source" AS a, l."online_channel" AS b, NULL::text AS by_name,
      NULL::text AS title, NULL::text AS body, NULL::text AS status, NULL::int AS ins, NULL::int AS outs, l."id" AS ref
    FROM "customer_leads" l
    WHERE ${leadSql} AND ${arrivedFrom(q.sources)} AND ${ARRIVED_SQL} >= ${fromUtc} AND ${ARRIVED_SQL} < ${toUtc}
    ORDER BY 2 DESC LIMIT ${take})`);

  if (q.sources.includes('zoho')) {
    const at = 'COALESCE(z."occurred_at", z."zoho_created_at")';
    parts.push(`(SELECT 'zoho', ${utc(at)}, l."id", z."module", z."kind", z."zoho_owner", z."title", left(z."body", 2000), z."status", NULL, NULL, z."module" || ':' || z."zoho_id"
    FROM "zoho_activities" z JOIN "customer_leads" l ON l."id" = z."customer_lead_id"
    WHERE z."module" IN ('Calls', 'Events', 'Tasks', 'Notes') AND ${at} >= ${fromTz} AND ${at} < ${toTz} AND ${leadSql}
    ORDER BY 2 DESC LIMIT ${take})`);
  }

  const chats = q.sources.filter((s) => CHAT_CHANNELS.includes(s));
  if (chats.length) {
    const sent = utc('m."sent_at"');
    // respond.io's chats copied into the inbox are respond.io's, read below from its own tables
    parts.push(`(SELECT 'chat', max(${sent}), l."id", c."channel", NULL, string_agg(DISTINCT u."name", ', '), NULL, NULL, NULL,
      (count(*) FILTER (WHERE m."direction" = 'in'))::int, (count(*) FILTER (WHERE m."direction" = 'out'))::int,
      c."id" || ':' || ${dayOf(sent)}::text
    FROM "inbox_conversations" c JOIN "customer_leads" l ON l."id" = c."customer_lead_id"
    JOIN "inbox_messages" m ON m."conversation_id" = c."id"
    LEFT JOIN "users" u ON u."id" = m."sent_by_id"
    WHERE c."channel" = ANY (${p.add(chats)}::text[]) AND c."account_id" NOT LIKE 'respondio:%' AND c."deleted_at" IS NULL AND c."group_kind" IS NULL
      AND c."last_at" >= ${fromTz} AND m."sent_at" >= ${fromTz} AND m."sent_at" < ${toTz} AND m."direction" IN ('in', 'out') AND ${leadSql}
    GROUP BY c."id", l."id", c."channel", ${dayOf(sent)}
    ORDER BY 2 DESC LIMIT ${take})`);
  }

  if (q.sources.includes('respondio')) {
    const src = 'COALESCE(ch."source", cc."source")';
    const name = 'COALESCE(ch."name", cc."name")';
    parts.push(`(SELECT 'respondio', max(m."sent_at"), l."id", ${src}, ${name}, NULL, NULL, NULL, NULL,
      (count(*) FILTER (WHERE m."traffic" = 'incoming'))::int, (count(*) FILTER (WHERE m."traffic" = 'outgoing'))::int,
      m."contact_id"::text || ':' || COALESCE(m."channel_id"::text, '-') || ':' || ${dayOf('m."sent_at"')}::text
    FROM "respondio_messages" m JOIN "respondio_contact_links" k ON k."respondio_contact_id" = m."contact_id"
    JOIN "customer_leads" l ON l."id" = k."customer_lead_id"
    LEFT JOIN "respondio_channels" ch ON ch."id" = m."channel_id" LEFT JOIN "respondio_contact_channels" cc ON cc."id" = m."channel_id"
    WHERE m."sent_at" >= ${fromUtc} AND m."sent_at" < ${toUtc} AND ${leadSql}
    GROUP BY m."contact_id", m."channel_id", l."id", ${src}, ${name}, ${dayOf('m."sent_at"')}
    ORDER BY 2 DESC LIMIT ${take})`);
  }

  const sql = `SELECT e.*, l."name" AS lead_name
  FROM (${parts.join('\n  UNION ALL\n  ')}) e JOIN "customer_leads" l ON l."id" = e.lead_id
  ORDER BY e.at DESC LIMIT ${take}`;
  return { sql, params: p.values };
}

/** A Lead Ads form behind a new lead. */
export interface LeadForm { formName: string | null; campaignName: string | null }

const ZOHO_WHAT: Record<string, string> = { Calls: 'Call', Events: 'Meeting', Tasks: 'Task', Notes: 'Note' };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 messages from the customer · 2 replies": how much was said, not what. */
export function chatLine(ins: number, outs: number): string {
  const said = [
    ins > 0 ? `${plural(ins, 'message')} from the customer` : null,
    outs > 0 ? plural(outs, 'reply', 'replies') : null,
  ].filter(Boolean);
  return said.join(' · ') || 'Messages';
}

/** The words of an origin: "Facebook Lead Ads", "WhatsApp", "Zoho", "respond.io". */
function originLabel(dataSource: string | null, onlineChannel: string | null): string {
  if (dataSource === RESPONDIO_SOURCE) return RESPONDIO_ORIGIN.label;
  const key = originOf(dataSource, onlineChannel);
  return ORIGINS.find((o) => o.key === key)?.label ?? 'Online';
}

/** One feed card. Every card opens the customer, so none needs a detail of its own. */
export function onlineCard(r: OnlineRow, form?: LeadForm | null) {
  const base = {
    type: 'online', occurredAt: new Date(r.at), actorPhoto: null, customerName: r.lead_name ?? '',
    link: `/customers/${r.lead_id}`, leadId: r.lead_id,
  };
  if (r.src === 'arrived') {
    const source = onlineSourceOf(r.a, r.b);
    const from = originLabel(r.a, r.b);
    return {
      ...base, id: `ol-new-${r.ref}`, kind: 'online_new', kindLabel: 'New lead', source,
      actor: from, title: `New lead from ${from}${form?.formName ? `, form "${form.formName}"` : ''}`,
      description: form?.campaignName ? `Campaign: ${form.campaignName}` : '',
    };
  }
  if (r.src === 'zoho') {
    const what = ZOHO_WHAT[r.a ?? ''] ?? 'Activity';
    const title = (r.title ?? '').trim();
    return {
      ...base, id: `ol-zoho-${r.ref}`, kind: 'zoho', kindLabel: 'Zoho', source: 'zoho' as const,
      actor: r.by_name?.trim() || 'Zoho', title: title ? `${what} (Zoho): ${title}` : `${what} (Zoho)`,
      description: [[r.b, r.status].filter((x) => x?.trim()).join(' · '), excerpt(r.body, [], 300)].filter(Boolean).join('\n'),
      link: `${base.link}?tab=Zoho`,
    };
  }
  if (r.src === 'chat') {
    const source = (CHAT_CHANNELS as readonly string[]).includes(r.a ?? '') ? (r.a as OnlineSource) : null;
    const label = source ? ONLINE_SOURCE_LABEL[source] : 'Chat';
    return {
      ...base, id: `ol-chat-${r.ref}`, kind: source ?? 'chat', kindLabel: label, source,
      actor: r.by_name?.trim() || label, title: `${label} chat: ${chatLine(r.ins ?? 0, r.outs ?? 0)}`,
      description: r.by_name?.trim() ? `Answered by ${r.by_name.trim()}` : '',
      ...(source === 'whatsapp' ? { link: `${base.link}?tab=WhatsApp` } : {}),
    };
  }
  const on = sourceText(r.a, r.b);
  return {
    ...base, id: `ol-rio-${r.ref}`, kind: 'respondio', kindLabel: 'respond.io', source: 'respondio' as const,
    actor: 'respond.io', title: `respond.io chat${on ? ` on ${on}` : ''}: ${chatLine(r.ins ?? 0, r.outs ?? 0)}`,
    description: '', link: `${base.link}?tab=Conversations`,
  };
}

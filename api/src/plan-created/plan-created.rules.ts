import { planTypeLabel } from '../common/report-types';

/**
 * "A seller enters a plan" — who is told, and in what words (manager, 2026-12-12; the owner chose
 * the recipients to be picked in the Notification Center, and plans entered in the Agency Matrix to
 * count as plans).
 *
 * The switch is `plan_created` (notification-gate/registry.ts). The people are a list kept in
 * `app_settings` under `plan_created_recipients` as `{ userIds: string[] }`, edited under that switch
 * on the Notification Center page. An empty list tells nobody: there is no default audience, so the
 * notification starts quiet until somebody is chosen.
 *
 * One message per save, to each chosen person: a single plan names the seller, the agency, the day
 * and the kind; several plans in one save (a bulk plan, a recurring one) are one summary. The person
 * who entered it is never told about their own plan, and nothing is sent for the plans the system
 * makes (auto-assign, scheduling) — only the paths a person uses call the notifier at all.
 */

export const PLAN_CREATED_KEY = 'plan_created';
export const PLAN_CREATED_RECIPIENTS_KEY = 'plan_created_recipients';
/** More than the office will ever pick; it keeps one save from fanning out to the whole company. */
export const MAX_RECIPIENTS = 50;

/** The list as stored, read defensively: anything that is not a list of ids is nobody. */
export function readRecipients(value: unknown): string[] {
  const ids = value && typeof value === 'object' && !Array.isArray(value) ? (value as { userIds?: unknown }).userIds : null;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))].slice(0, MAX_RECIPIENTS);
}

/** What a manager saved, checked against the people who can sign in. */
export function cleanRecipients(body: unknown, activeUserIds: ReadonlySet<string>): { userIds: string[] } | { error: string } {
  const raw = body && typeof body === 'object' ? (body as { userIds?: unknown }).userIds : undefined;
  if (!Array.isArray(raw)) return { error: 'Send the list of people as userIds.' };
  const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
  if (ids.length > MAX_RECIPIENTS) return { error: `Choose at most ${MAX_RECIPIENTS} people.` };
  const unknown = ids.filter((id) => !activeUserIds.has(id));
  if (unknown.length) return { error: `${unknown.length === 1 ? 'One person' : `${unknown.length} people`} in the list cannot sign in any more. Take them out and save again.` };
  return { userIds: ids };
}

/** Everybody on the list except the person who entered the plan. */
export function notifyWhom(recipients: readonly string[], creatorUserId: string | null | undefined): string[] {
  return [...new Set(recipients)].filter((id) => !!id && id !== creatorUserId);
}

/** Where the plan was entered: the activity forms (Activity Plan, My Day, Add Visit), the Matrix, or a bulk plan. */
export type PlanVia = 'activity_plan' | 'matrix' | 'bulk';

export interface PlanBrief {
  id?: string | null;
  agencyName?: string | null;
  sellerName?: string | null;
  planDate: Date | string;
  actionType?: string | null;
  workflowTemplate?: string | null;
  plannedCommunicationType?: string | null;
}

const ACTION_LABEL: Record<string, string> = {
  call: 'Call', visit_us: 'Agency Visits Us', bring_customer: 'Bring Customer', other: 'Other',
};

/** "Call Agency", "We Visit the Agency Office", "Old Customer" … and "Visit" for a plain one. */
export function planKindLabel(p: Pick<PlanBrief, 'actionType' | 'workflowTemplate' | 'plannedCommunicationType'>): string {
  return planTypeLabel(p) ?? ACTION_LABEL[p.actionType ?? ''] ?? 'Visit';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A plan day is a @db.Date: midnight UTC, so it is read in UTC and never shifts by a time zone. */
const asDay = (d: Date | string) => (d instanceof Date ? d : new Date(String(d).length === 10 ? `${d}T00:00:00.000Z` : d));
const dayLabel = (d: Date, year = false) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;

/** "24 Dec", "15–19 Dec", "28 Nov – 3 Dec", "28 Dec 2026 – 3 Jan 2027". */
export function dayRangeLabel(days: (Date | string)[]): string {
  const ts = days.map(asDay).filter((d) => !Number.isNaN(d.getTime())).sort((a, b) => a.getTime() - b.getTime());
  if (!ts.length) return '';
  const a = ts[0];
  const b = ts[ts.length - 1];
  if (a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10)) return dayLabel(a);
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${dayLabel(a, true)} – ${dayLabel(b, true)}`;
  if (a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS[a.getUTCMonth()]}`;
  return `${dayLabel(a)} – ${dayLabel(b)}`;
}

export interface PlanCreatedMessage { title: string; body: string; link: string; tag: string }

/**
 * The words of the one message a save sends.
 *
 *   one plan     New plan: Aleksei → Trivedi Real Estate, 24 Dec (Call Agency)
 *   several      Aleksei planned 12 visits for 15–19 Dec
 *                Nina planned 12 visits for Aleksei, 15–19 Dec   (entered for somebody else)
 */
export function planCreatedMessage(input: { creatorName: string; plans: PlanBrief[]; total?: number; via: PlanVia }): PlanCreatedMessage | null {
  const plans = input.plans;
  const n = Math.max(input.total ?? plans.length, 0);
  if (!n || !plans.length) return null;
  const creator = input.creatorName.trim() || 'Somebody';
  const where = input.via === 'matrix' ? ' in the Agency Matrix' : input.via === 'bulk' ? ' as a bulk plan' : '';

  if (n === 1) {
    const p = plans[0];
    const seller = p.sellerName?.trim() || creator;
    return {
      title: `New plan: ${seller} → ${p.agencyName?.trim() || 'an agency'}, ${dayRangeLabel([p.planDate])} (${planKindLabel(p)})`,
      body: `Entered by ${creator}${where}.`,
      link: p.id ? `/visits/${p.id}` : '/plans',
      tag: `plan_created-${p.id ?? dayRangeLabel([p.planDate])}`,
    };
  }

  const sellers = [...new Set(plans.map((p) => p.sellerName?.trim()).filter((s): s is string => !!s))];
  const forWhom = sellers.length === 1 && sellers[0] !== creator ? ` for ${sellers[0]},` : ' for';
  const noun = plans.every((p) => /visit/i.test(planKindLabel(p))) ? 'visits' : 'activities';
  const agencies = [...new Set(plans.map((p) => p.agencyName?.trim()).filter((s): s is string => !!s))];
  const named = agencies.slice(0, 3);
  const more = agencies.length - named.length;
  const list = named.length ? `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}. ` : '';
  return {
    title: `${creator} planned ${n} ${noun}${forWhom} ${dayRangeLabel(plans.map((p) => p.planDate))}`,
    body: `${list}Entered by ${creator}${where}${sellers.length > 1 ? `, for ${sellers.length} sellers` : ''}.`,
    link: '/plans',
    tag: `plan_created-${plans.map((p) => p.id).find(Boolean) ?? `${creator}-${dayRangeLabel(plans.map((p) => p.planDate))}`}`,
  };
}

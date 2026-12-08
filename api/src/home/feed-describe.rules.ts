/**
 * What a row in the Home Activity Feed SAYS — kept apart from the queries so it can be tested alone.
 *
 * Reported 2026-11-26 with two screenshots. The feed was a column of identical cards:
 *
 *     Taisa · Visit Plan        edited Site Visit plan / Changed: checklist
 *     Taisa · Visit Plan        edited Site Visit plan / Changed: checklist
 *     Taisa · Visit Plan        edited Site Visit plan / Changed: workflowTemplate
 *     Taisa · Activity          Call / Text / X Agents Co., Ltd. / appointment in booth
 *
 * Four separate faults, traced before anything was written:
 *
 *  1. EVERY tick is a row. `setChecklist`, `toggleStep`, `setOutcome`, `setNextAction` and
 *     `setTemplate` each write their own audit row, and the feed printed each one as a card. One
 *     person preparing one plan produced a screenful.
 *  2. NO AGENCY. Those rows carry `{ changes: ['checklist'], checklist }` and nothing else. The feed
 *     looked for `meta.agencyName`, found none, and printed no agency — for a plan that has one.
 *  3. THE WRONG KIND. The audit rows were labelled with a constant, "Site Visit plan", so a Call
 *     plan's checklist read as a site visit's.
 *  4. "Call / Text" IS TWO THINGS. A Call / Text plan records `communicationType` (call | text) and a
 *     platform when the activity is done. The feed read only the template and so could never say
 *     which one happened. A phone call and a LINE message are different activities to a manager.
 *
 * The rules here: name the kind from the plan (Call and Text apart once recorded), say in words
 * what changed, and fold one person's edits to one plan on one day into a single card.
 */
import { activityKindOf, ACTIVITY_LABEL } from '../common/activity-label';
import { callTextLabel, callTextNoun, callTextState } from '../common/call-or-text';
import { planTypeLabel, reportOnlyType } from '../common/report-types';
import { labelFromKey, prettyValue } from './pretty-value';

/** The plan fields these rules read. A query selecting fewer silently falls back to "Call / Text". */
export type FeedPlan = {
  workflowTemplate?: string | null;
  actionType?: string | null;
  communicationType?: string | null;
  /** Chosen when the plan was made (2026-11-30). Read only while nothing has been recorded. */
  plannedCommunicationType?: string | null;
  communicationPlatform?: string | null;
  communicationPlatformOther?: string | null;
};

/**
 * The kind of a plan as the feed shows it — a key (for colour and filtering), the words on the chip,
 * and the noun for sentences ("Cancelled the Call plan").
 *
 * A Call / Text plan is ONE of the two (owner, 2026-11-30: "cannot be both text and call"):
 *
 *     recorded call            kind 'call'       "Called"
 *     recorded text            kind 'text'       "Texted"
 *     planned call, not done   kind 'call'       "Plan to call"
 *     planned text, not done   kind 'text'       "Plan to text"
 *     neither (an old plan)    kind 'call_text'  "Call / Text"
 *
 * What was recorded wins over what was planned. A planned call files under the Call filter, so the
 * kind key is the same for planned and done — only the words say which.
 */
export function feedKindOf(plan?: FeedPlan | null): { kind: string; label: string; noun: string } {
  const k = activityKindOf(plan);
  if (k === 'call') {
    return { kind: callTextState(plan).kind, label: callTextLabel(plan), noun: callTextNoun(plan) };
  }
  // A report type is named as it was filed (2026-12-08): "Old Customer", not "Other".
  const own = reportOnlyType(plan?.workflowTemplate)?.label;
  return { kind: k, label: own ?? ACTIVITY_LABEL[k], noun: own ?? ACTIVITY_LABEL[k] };
}

/** "LINE", or the free text a person typed for "Others"; null when nothing was recorded. */
export function platformOf(plan?: FeedPlan | null): string | null {
  const p = String(plan?.communicationPlatform ?? '').trim();
  if (!p) return null;
  if (p === 'Others') return String(plan?.communicationPlatformOther ?? '').trim() || 'Other';
  return p;
}

/**
 * The headline of an activity report: "Called via LINE", "Texted via WhatsApp", "Site Visit".
 * "Mobile" is how a plain phone call is recorded, so it reads as "Called by phone".
 *
 * Past tense only once the activity is RECORDED (2026-11-30). A report written on a plan whose
 * call / text step is still open says what was planned ("Plan to call"), not that it happened.
 */
export function reportHeadline(plan?: FeedPlan | null): string {
  const { kind, label } = feedKindOf(plan);
  if ((kind === 'call' || kind === 'text') && !callTextState(plan).recorded) return label;
  const platform = platformOf(plan);
  if (kind === 'call') return platform && platform !== 'Mobile' ? `Called via ${platform}` : 'Called by phone';
  if (kind === 'text') return platform ? `Texted via ${platform}` : 'Texted';
  return label;
}

/** 2026-11-26 → "26 Nov". Bangkok, because every plan date and due date is a Bangkok day. */
/**
 * A tick in the Agency Matrix, as a Home feed card (owner, 2026-12-01: "Phak updated the task and
 * it does not show on the main page"). Marking LINE / call / visit "done" in the Matrix writes an
 * `agency_matrix` History row and a done VisitPlan, but no visit REPORT - and the feed showed
 * activities only through reports, so the work was invisible on Home.
 *
 * Only the rows a person writes from the Matrix (`via: 'matrix'`); the rows an appointment writes
 * into the Matrix (`via: 'appointment_*'`) already reach the feed as the appointment itself.
 * Returns null for anything else, so an unknown row never becomes a misleading card.
 */
const MATRIX_DONE_TITLE: Record<string, string> = {
  plan: 'Plan done', call: 'Called the agency', line: 'Contacted the agency on LINE', visit: 'Visited the agency',
  visit_us: 'The agency visited us', bring_customer: 'The agency brought a customer', event: 'Event done', other: 'Activity done',
};
export function matrixFeedEntry(meta: any): { kind: string; label: string; title: string; day: string | null } | null {
  if (!meta || meta.via !== 'matrix') return null;
  const t = String(meta.activityType ?? '');
  if (!Object.prototype.hasOwnProperty.call(MATRIX_DONE_TITLE, t)) return null;
  const label = (ACTIVITY_LABEL as Record<string, string>)[t] ?? t;
  const day = typeof meta.date === 'string' ? meta.date : null;
  const status = String(meta.status ?? '');
  let title: string;
  if (typeof meta.note === 'string' && meta.note.startsWith('removed ')) title = `Removed a ${label} mark`;
  else if (Array.isArray(meta.changes) && meta.changes.includes('tags')) title = `Updated the follow-up flags on a ${label}`;
  else if (status === 'done') title = MATRIX_DONE_TITLE[t];
  else if (status === 'cancelled') title = `${label} cancelled`;
  else title = `${label} planned`;
  return { kind: t, label, title, day };
}

export function shortDay(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' });
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * One plan audit row as a sentence, plus the key that says which piece of the plan it is about.
 *
 * The key is what lets a folded card keep only the LATEST checklist: the checklist is a state, and
 * "Brochure (1 of 6)" followed by "Brochure, Contract (2 of 6)" is one fact told twice. Two
 * different steps are two facts, so a step's key carries the step.
 */
export function planChange(
  action: string,
  meta: Record<string, unknown> | null | undefined,
  noun: string,
): { key: string; text: string } {
  const m = (meta ?? {}) as Record<string, any>;
  if (action === 'create') {
    const after = (m.after ?? {}) as Record<string, any>;
    if (typeof after.created === 'number') return { key: 'create', text: `Planned ${after.created} activities` };
    if (after.recurring && typeof after.count === 'number') return { key: 'create', text: `Planned a ${noun} on ${after.count} dates` };
    const day = shortDay(after.planDate);
    return { key: 'create', text: `Planned a ${noun}${day ? ` for ${day}` : ''}` };
  }
  if (action === 'delete') return { key: 'delete', text: `Deleted the ${noun}` };

  const changes: string[] = Array.isArray(m.changes) ? m.changes.map(String) : [];
  const field = changes[0] ?? '';
  const reason = str(m.reason);
  switch (field) {
    case 'checklist':
      return { key: 'checklist', text: `Checklist: ${prettyValue(m.checklist)}` };
    case 'workflowSteps': {
      const step = str(m.step) ?? 'a';
      return { key: `step:${step}`, text: `${m.done === false ? 'Reopened' : 'Completed'} the ${labelFromKey(step)} step` };
    }
    case 'outcome': {
      const o = str(m.outcome);
      const note = str(m.note);
      return { key: 'outcome', text: `Outcome: ${o ? labelFromKey(o) : 'cleared'}${note ? ` — ${note}` : ''}` };
    }
    case 'nextActionType': {
      const t = str(m.nextActionType);
      const day = shortDay(m.nextActionAt);
      return { key: 'next', text: `Next action: ${t ? labelFromKey(t) : 'none'}${day ? `, due ${day}` : ''}` };
    }
    case 'workflowTemplate': {
      // Call and Text are one template and two types, so a correction between them says which.
      const words = (tpl: string | null, said: string | null) => (tpl === 'call_appointment' && said
        ? planTypeLabel({ workflowTemplate: tpl, communicationType: said })!
        : feedKindOf({ workflowTemplate: tpl }).label);
      const to = words(str(m.workflowTemplate), str(m.callOrText));
      const from = str(m.previousTemplate) ? words(str(m.previousTemplate), str(m.previousCallOrText)) : null;
      return { key: 'template', text: from && from !== to ? `Changed the type from ${from} to ${to}` : `Set the type to ${to}` };
    }
    case 'status': {
      const s = str((m.after ?? {}).status);
      if (s === 'cancelled') return { key: 'status', text: `Cancelled the ${noun}${reason ? ` — ${reason}` : ''}` };
      return { key: 'status', text: `Marked the ${noun} ${s ? labelFromKey(s).toLowerCase() : 'updated'}` };
    }
    case 'reschedule': {
      const day = shortDay(m.newDate);
      return { key: 'reschedule', text: `Rescheduled${day ? ` to ${day}` : ''}${reason ? ` — ${reason}` : ''}` };
    }
    case 'checkin': {
      const dist = typeof m.distanceMeters === 'number' ? `, ${Math.round(m.distanceMeters)} m from the agency` : '';
      return { key: 'checkin', text: `Checked in${dist}` };
    }
    case 'checkinSkippedReason':
      return { key: 'skip', text: `Could not check in${reason ? ` — ${reason}` : ''}` };
    default:
      return {
        key: `other:${changes.join(',')}`,
        text: changes.length ? `Updated ${changes.map((c) => labelFromKey(c).toLowerCase()).join(', ')}` : `Updated the ${noun}`,
      };
  }
}

/** The fields a feed row needs for folding. Everything else on the row is carried through as is. */
export type Foldable = {
  occurredAt: Date | string;
  title: string;
  /** Rows with the same key fold into one card. No key: never folded. */
  foldKey?: string;
  /** Which piece of the record the row is about — the newest row per piece is kept. */
  changeKey?: string;
  /** The line this row contributes to a folded card; the title when not given. */
  line?: string;
  count?: number;
  details?: string[];
};

/** At most this many lines on a folded card; the rest are counted, not listed. */
export const FOLD_DETAIL_LIMIT = 4;

/**
 * Fold rows that share a `foldKey` into the NEWEST of them.
 *
 * Input must be newest first (the feed sorts before calling). The card keeps the newest row's id,
 * time and photo, so "open" lands on the latest change and the card sits where that change belongs.
 * Rows need not be adjacent: one person's edits to one plan, interleaved with other people's work,
 * are still one thing that person did.
 */
export function foldFeed<T extends Foldable>(rows: T[], subject: (row: T, n: number) => string): T[] {
  const out: T[] = [];
  const groups = new Map<string, { head: T; seen: Set<string>; lines: string[] }>();
  for (const row of rows) {
    if (!row.foldKey) { out.push(row); continue; }
    const g = groups.get(row.foldKey);
    if (!g) {
      const head = { ...row, count: 1 };
      groups.set(row.foldKey, { head, seen: new Set([row.changeKey ?? row.line ?? row.title]), lines: [row.line ?? row.title] });
      out.push(head);
      continue;
    }
    g.head.count = (g.head.count ?? 1) + 1;
    const key = row.changeKey ?? row.line ?? row.title;
    if (!g.seen.has(key)) { g.seen.add(key); g.lines.push(row.line ?? row.title); }
  }
  for (const g of groups.values()) {
    if ((g.head.count ?? 1) < 2) continue;
    // Three checklist ticks are one fact — the checklist as it now stands — so the card says that
    // fact as its headline (with the "3 updates" count beside it), not "3 updates" over one bullet.
    if (g.lines.length === 1) continue;
    // Oldest first reads as what happened, in order.
    const lines = [...g.lines].reverse();
    // Too many: the newest are listed and the earlier ones counted, so the card ends on the latest.
    const hidden = lines.length - FOLD_DETAIL_LIMIT;
    g.head.details = hidden > 0
      ? [`${hidden} earlier ${hidden === 1 ? 'change' : 'changes'}`, ...lines.slice(hidden)]
      : lines;
    g.head.title = subject(g.head, g.head.count ?? 1);
  }
  return out;
}

/** "updated" → "Updated". */
export function capitalise(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** The Bangkok day of an instant, as the folding window. */
export function bangkokDay(v: Date | string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

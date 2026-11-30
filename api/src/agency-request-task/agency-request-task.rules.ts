/**
 * An agency request and the Management task it opens - pure rules (owner, 2026-11-30).
 *
 * The owner asked, for the Agency Requests page (/advertising): "connect this page to management
 * task: every time someone requests approval it needs to be copied to management task, and if we
 * update there it will also update or show here; if our staff tag management it should show also
 * in management task."
 *
 * Agency Requests is two kinds of record on one page, and both open a task:
 *
 *   advertising_request   Advertising Support - a chain of four reviews, then a running campaign
 *   material_request      Marketing Materials - one approval, then a delivery that takes stock out
 *
 * Neither has approve/reject on one person: each has STAGES, and at every stage the module says who
 * may act. The task follows the stage: its people are the people who may act now, and when the
 * request moves on the task is handed to the next stage's people, with a line in its thread.
 *
 * ── When the task opens ──────────────────────────────────────────────────────
 *
 * On SUBMIT, not on save. "New Request" saves a draft that only its writer sees and nobody is asked
 * to act on; submitting is the moment somebody "requests approval" - the module tells the managers
 * then, and the task opens then. A material request rejected and submitted again gets its own task
 * back, reopened (one task per request - the pair sourceType + sourceId is unique).
 *
 * ── Who holds the task at each stage (the people the module tells at that stage) ──
 *
 *   Marketing Materials   (material-request.rules.ts actionRefusal)
 *     pending              managers         approve / reject - any manager; the managers are told
 *     approved             Agency Support   deliver - inventoryCan.postTransaction; the support
 *                                           positions are told "approved" (managers if there are none)
 *     delivered            -> task done
 *     rejected / cancelled -> task cancelled, with the reason
 *
 *   Advertising Support   (AdvertisingService.isMgr - any manager, at every stage)
 *     marketing, agency_support, cmo, ceo
 *                          managers         approve -> the next review; reject
 *     approved             managers         Mark Running
 *     running              managers         Mark Completed
 *     completed            -> task done
 *     rejected             -> task cancelled, with the reason
 *
 * Nobody named is the one owner of a stage - "any manager" is the module's own rule - so the lead is
 * one of them (a plain `manager` before an admin account, then by name) and the rest are on the task
 * beside them, exactly the people the module's own message went to.
 *
 * ── Closing the task from the task side ──────────────────────────────────────
 *
 * "Done" means: do THIS stage's action, through the module's own method, by somebody the module
 * allows. For most stages that moves the request on and hands the task to the next stage's people -
 * so a Done can come back as the same task, open, with new people and a new title. Only the last
 * stage's action closes it.
 *
 *   material   pending    Done -> approve()     Cancelled -> reject(reason)
 *              approved   refused: delivering takes stock out of a location chosen then, with proof
 *                         of the handover attached first - done on the request, never from a task.
 *                         Stock therefore goes down once, in deliver(), and nowhere else.
 *   advertising  review   Done -> approve()     Cancelled -> reject(reason)
 *              approved   Done -> Mark Running  Cancelled refused (the page offers no reject there)
 *              running    Done -> Mark Completed (closes the task)
 *
 * ── Tagged people ────────────────────────────────────────────────────────────
 *
 * Neither kind has a field for tagging or copying anybody in, so there is nobody extra to add.
 */
import { AD_CHAIN, AD_STAGE_LABEL } from '../advertising/advertising-stages';
import { MATERIAL_STAGE_LABEL } from '../material-request/material-request.rules';

export const AD_TASK_SOURCE = 'advertising_request';
export const MATERIAL_TASK_SOURCE = 'material_request';
export type AgencyRequestKind = typeof AD_TASK_SOURCE | typeof MATERIAL_TASK_SOURCE;
export const AGENCY_REQUEST_SOURCES: readonly string[] = [AD_TASK_SOURCE, MATERIAL_TASK_SOURCE];

/** The tag both kinds' tasks carry - what puts them on the Management board. */
export const AGENCY_REQUEST_TASK_TAG = 'agency_request';

/** Who acts at a stage: the managers, or the people who hand stock out. */
export type StageHolders = 'managers' | 'fulfilment';

/** What the task side may ask of the request at its current stage. */
export type TaskStepAction = 'approve' | 'reject' | 'running' | 'completed';

export interface TaskStep {
  holders: StageHolders;
  /** What the stage waits for, for the task title: "Approve", "Deliver", "CMO approval". */
  action: string;
  /** What Done on the task does at this stage, or null when it is done on the request only. */
  done: TaskStepAction | null;
  /** What Cancelled on the task does at this stage, or null when it is done on the request only. */
  cancel: TaskStepAction | null;
  /** Why Done / Cancelled is refused from the task at this stage. */
  refusal?: string;
}

const KIND_LABEL: Record<AgencyRequestKind, string> = {
  advertising_request: 'Advertising request',
  material_request: 'Material request',
};

export const kindLabel = (kind: AgencyRequestKind) => KIND_LABEL[kind];

export function stageLabel(kind: AgencyRequestKind, stage: string): string {
  return (kind === AD_TASK_SOURCE ? AD_STAGE_LABEL : MATERIAL_STAGE_LABEL)[stage] ?? stage;
}

/** Where the request opens. Relative, for the web router - the routes notifications already use. */
export const agencyRequestPath = (kind: AgencyRequestKind, id: string) =>
  kind === AD_TASK_SOURCE ? `/advertising/${id}` : `/material-requests/${id}`;

/** The stage the task is working on, or null when the request is not waiting on anybody (draft, or finished). */
export function stepOf(kind: AgencyRequestKind, stage: string): TaskStep | null {
  if (kind === MATERIAL_TASK_SOURCE) {
    if (stage === 'pending') return { holders: 'managers', action: 'Approve', done: 'approve', cancel: 'reject' };
    if (stage === 'approved') {
      return {
        holders: 'fulfilment', action: 'Deliver', done: null, cancel: null,
        refusal: 'Deliver or cancel this on the material request itself: delivery takes the stock out of a location you choose there, with the proof of handover attached.',
      };
    }
    return null;
  }
  if ((AD_CHAIN as readonly string[]).includes(stage)) {
    return { holders: 'managers', action: AD_STAGE_LABEL[stage], done: 'approve', cancel: 'reject' };
  }
  const runRefusal = 'An approved campaign is not rejected from its task. Open the advertising request.';
  if (stage === 'approved') return { holders: 'managers', action: 'Mark Running', done: 'running', cancel: null, refusal: runRefusal };
  if (stage === 'running') return { holders: 'managers', action: 'Mark Completed', done: 'completed', cancel: null, refusal: runRefusal };
  return null;
}

/** What a finished request makes of its task, or null while it is still moving. */
export function taskEndFor(kind: AgencyRequestKind, stage: string): 'done' | 'cancelled' | null {
  if (kind === MATERIAL_TASK_SOURCE) {
    if (stage === 'delivered') return 'done';
    if (stage === 'rejected' || stage === 'cancelled') return 'cancelled';
    return null;
  }
  if (stage === 'completed') return 'done';
  if (stage === 'rejected') return 'cancelled';
  return null;
}

/** "Material request MR-20261130-01 - World Class: Deliver". */
export function taskTitleFor(kind: AgencyRequestKind, r: { requestNo: string; stage: string }, agencyName?: string | null): string {
  const step = stepOf(kind, r.stage);
  const head = `${KIND_LABEL[kind]} ${r.requestNo}${agencyName ? ` - ${agencyName}` : ''}`;
  return (step ? `${head}: ${step.action}` : head).slice(0, 300);
}

/** What was asked, who asked, and the way back. Files are not copied: the task page shows the request's own. */
export function taskDescriptionFor(
  kind: AgencyRequestKind,
  r: { id: string },
  facts: { summary?: string | null; requester?: string | null; agency?: string | null },
  appUrl: string,
): string {
  const lines: string[] = [];
  if (facts.summary?.trim()) lines.push(facts.summary.trim(), '');
  lines.push(`Requested by ${facts.requester || 'someone'}.`);
  if (facts.agency) lines.push(`Agency: ${facts.agency}`);
  lines.push(`Open the request: ${appUrl}${agencyRequestPath(kind, r.id)}`);
  return lines.join('\n').slice(0, 8000);
}

/** The line the task's thread gets when the request moves to another stage and the task changes hands. */
export function handoverNote(kind: AgencyRequestKind, from: string, to: string, actorName: string, note?: string | null): string {
  const who = actorName || 'Someone';
  const why = note?.trim() ? ` (${note.trim()})` : '';
  const step = stepOf(kind, to);
  const next = step ? ` Next: ${step.action}, by ${step.holders === 'fulfilment' ? 'Agency Support' : 'a manager'}.` : '';
  return `${who} moved the request from ${stageLabel(kind, from)} to ${stageLabel(kind, to)}${why}.${next}`;
}

/** The line the task's thread gets when the request finishes and closes it. */
export function endNote(kind: AgencyRequestKind, stage: string, actorName: string, reason?: string | null): string {
  const who = actorName || 'Someone';
  const why = reason?.trim() ? `: ${reason.trim()}` : '.';
  if (stage === 'delivered') return `${who} delivered the materials. This task is completed.`;
  if (stage === 'completed') return `${who} marked the campaign completed. This task is completed.`;
  if (stage === 'cancelled') return `${who} cancelled the request${why} This task is cancelled.`;
  return `${who} rejected the request${why} This task is cancelled.`;
}

/** The reason a cancelled task carries. */
export function endReason(kind: AgencyRequestKind, stage: string, reason?: string | null): string {
  const what = `${KIND_LABEL[kind]} ${stage === 'cancelled' ? 'cancelled' : 'rejected'}`;
  return reason?.trim() ? `${what}: ${reason.trim()}` : what;
}

/**
 * The lead first: a plain `manager` before an admin account (admins are often IT or system
 * accounts), then by name. Everybody stays on the task - any of them may act.
 */
export function orderHolders(users: { id: string; name?: string | null; role?: string | null }[]): string[] {
  const rank = (r?: string | null) => (r === 'manager' ? 0 : 1);
  return [...users]
    .sort((a, b) => rank(a.role) - rank(b.role) || String(a.name ?? '').localeCompare(String(b.name ?? '')))
    .map((u) => u.id);
}

/** The fields a task gets when it is handed to the next stage's people. It starts again for them. */
export function handoverData(title: string, people: string[]): Record<string, unknown> {
  const data: Record<string, unknown> = { title, status: 'pending', startedAt: null, doneAt: null, reason: null };
  if (people.length) {
    data.assignedToId = people[0];
    data.assigneeIds = people.slice(0, 20);
  }
  return data;
}

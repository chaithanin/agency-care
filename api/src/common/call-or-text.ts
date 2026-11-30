/**
 * Call OR text — one of them, chosen when the plan is made.
 *
 * Owner, 2026-11-30, over a screenshot of the Home feed showing "Phak · Call / Text · Checklist:
 * Price List (1 of 6)": "the report shows 'Call / Text' — cannot be both text and call, need to
 * choose only one: plan to call or called, or plan to text or texted." Decided: choose at plan time.
 *
 * Two fields, on purpose:
 *
 *   plannedCommunicationType   what the rep MEANT to do, chosen on the plan form. Nothing depends on
 *                              it except the words on screen and the pre-selection when recording.
 *   communicationType          what HAPPENED, recorded on the Call / Text step. Its presence completes
 *                              the call_text step and blocks Cancel Plan, which is exactly why the
 *                              intention cannot be stored there.
 *
 * What happened always wins: a plan to call that ended as a LINE message is "Texted".
 *
 * No Prisma, no clock — every caller (the plan forms' API, the Matrix, the feed) asks this file.
 */

export const CALL_TEXT_TEMPLATE_KEY = 'call_appointment';
export const CALL_OR_TEXT = ['call', 'text'] as const;
export type CallOrText = (typeof CALL_OR_TEXT)[number];

/**
 * Check a submitted plan-time choice against the plan it is for.
 *
 *  - absent (undefined, null, '') → `null`: an old client, or the mobile app, that does not send it.
 *    The plan is still created and simply reads "Call / Text" until somebody records what happened.
 *  - 'call' / 'text' on a Call / Text plan → that value.
 *  - anything else, or a choice on a plan that is not Call / Text → an error, shown to the person as a
 *    400. Storing "call" on a site visit would put a fact on it that no screen can show or correct.
 */
export function checkCallOrText(
  value: unknown,
  workflowTemplate: string | null | undefined,
): { value: CallOrText | null; error?: string } {
  if (value === undefined || value === null || value === '') return { value: null };
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!(CALL_OR_TEXT as readonly string[]).includes(v)) {
    return { value: null, error: `Choose Call or Text — "${String(value)}" is not one of them` };
  }
  if ((workflowTemplate ?? '').trim() !== CALL_TEXT_TEMPLATE_KEY) {
    return { value: null, error: 'Call or Text can only be chosen for a Call / Text plan' };
  }
  return { value: v as CallOrText };
}

/** The plan fields the state reads. */
export type CallTextPlanLike = {
  communicationType?: string | null;
  plannedCommunicationType?: string | null;
};

const asCallOrText = (v: unknown): CallOrText | null => {
  const s = String(v ?? '').trim().toLowerCase();
  return (CALL_OR_TEXT as readonly string[]).includes(s) ? (s as CallOrText) : null;
};

/**
 * Where a Call / Text plan stands. `kind` is 'call_text' only when nobody has said which — an old
 * plan with nothing recorded. Recorded beats planned.
 */
export function callTextState(plan?: CallTextPlanLike | null): { kind: CallOrText | 'call_text'; recorded: boolean } {
  const recorded = asCallOrText(plan?.communicationType);
  if (recorded) return { kind: recorded, recorded: true };
  const planned = asCallOrText(plan?.plannedCommunicationType);
  if (planned) return { kind: planned, recorded: false };
  return { kind: 'call_text', recorded: false };
}

/** "Plan to call" / "Plan to text" / "Called" / "Texted" — or "Call / Text" when neither is known. */
export function callTextLabel(plan?: CallTextPlanLike | null): string {
  const s = callTextState(plan);
  if (s.kind === 'call') return s.recorded ? 'Called' : 'Plan to call';
  if (s.kind === 'text') return s.recorded ? 'Texted' : 'Plan to text';
  return 'Call / Text';
}

/** The activity as a noun, for sentences such as "Cancelled the call plan": Call, Text, Call / Text. */
export function callTextNoun(plan?: CallTextPlanLike | null): string {
  const s = callTextState(plan);
  return s.kind === 'call' ? 'Call' : s.kind === 'text' ? 'Text' : 'Call / Text';
}

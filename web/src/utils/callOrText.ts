/**
 * Call OR text — chosen when a Call / Text plan is made (owner, 2026-11-30: "cannot be both text and
 * call, need to choose only one: plan to call or called, or plan to text or texted").
 *
 * The browser's copy of api/src/common/call-or-text.ts. Two fields on the plan:
 *   plannedCommunicationType  what the rep meant to do (picked on the plan form)
 *   communicationType         what happened (recorded on the Call / Text step) — this one wins
 * No React here, so the rules can be read and tested without a page.
 */

export type CallOrText = 'call' | 'text';
export const CALL_TEXT_TEMPLATE = 'call_appointment';

export const CALL_OR_TEXT_OPTIONS: readonly { value: CallOrText; label: string }[] = [
  { value: 'call', label: 'Call' },
  { value: 'text', label: 'Text' },
];

const asCallOrText = (v: unknown): CallOrText | null => {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'call' || s === 'text' ? s : null;
};

export type CallTextPlanLike = { communicationType?: string | null; plannedCommunicationType?: string | null };

/** Recorded beats planned; 'call_text' only when neither is known (a plan made before 2026-11-30). */
export function callTextState(plan?: CallTextPlanLike | null): { kind: CallOrText | 'call_text'; recorded: boolean } {
  const recorded = asCallOrText(plan?.communicationType);
  if (recorded) return { kind: recorded, recorded: true };
  const planned = asCallOrText(plan?.plannedCommunicationType);
  if (planned) return { kind: planned, recorded: false };
  return { kind: 'call_text', recorded: false };
}

/** "Plan to call" / "Plan to text" / "Called" / "Texted", or "Call / Text" when neither is known. */
export function callTextLabel(plan?: CallTextPlanLike | null): string {
  const s = callTextState(plan);
  if (s.kind === 'call') return s.recorded ? 'Called' : 'Plan to call';
  if (s.kind === 'text') return s.recorded ? 'Texted' : 'Plan to text';
  return 'Call / Text';
}

/** The value to pre-select on the "record what happened" step: what was recorded, else what was planned. */
export function preselectCallOrText(plan?: CallTextPlanLike | null): CallOrText | '' {
  const s = callTextState(plan);
  return s.kind === 'call_text' ? '' : s.kind;
}

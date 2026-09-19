// #template-availability — TEMPORARY frontend product restriction on which workflow templates
// Sales can currently launch / switch to. The BACKEND (api/src/visit/visit-workflow.service.ts →
// WORKFLOW_TEMPLATES) still defines and returns ALL six templates and remains authoritative; this
// module only controls the UI (Agency Matrix selector, Visit Workflow template dropdown). Keys are
// the ACTUAL backend workflowTemplate keys — do NOT rename them.

/** Templates Sales can currently select / launch. Everything else is "Coming Soon". */
export const ACTIVE_TEMPLATE_KEYS: readonly string[] = ['routine_visit', 'call_appointment'];

/** Desired UI order: the two active first, then the four "Coming Soon". */
export const TEMPLATE_ORDER: readonly string[] = [
  'routine_visit', // Visit Agency
  'call_appointment', // Call / Text
  'call_followup', // Call Follow-up
  'onboarding', // New Agency Onboarding
  'bring_customer', // Bring Customer
  'training', // Training / Event
];

export const COMING_SOON_LABEL = 'Coming Soon';

export function isTemplateActive(key: string | null | undefined): boolean {
  return !!key && ACTIVE_TEMPLATE_KEYS.includes(key);
}

export interface TemplateOption {
  key: string;
  label: string;
}

/**
 * Sort a {key,label}[] list into TEMPLATE_ORDER (active-first) and tag each entry active/coming-soon.
 * Unknown keys (should not happen — backend is the source) are appended, treated as inactive.
 */
export function orderTemplates<T extends TemplateOption>(list: T[]): (T & { active: boolean })[] {
  const rank = (k: string) => {
    const i = TEMPLATE_ORDER.indexOf(k);
    return i < 0 ? TEMPLATE_ORDER.length : i;
  };
  return [...list]
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map((t) => ({ ...t, active: isTemplateActive(t.key) }));
}

/**
 * Who a new promotion goes to, on the Create Promotion form (FR15; online and freelance added by
 * the owner's feedback of 15 Dec 2026, #16: "all / online / freelance / a selected list").
 *
 * Pure, so a test can hold it to the server's rule (api/src/agency-promotion/audience.rules.ts):
 * every choice but a selection is a WORD the server resolves from the master list - never a list
 * built here, because this page's agency picker stops at 50.
 */

export type FormAudience = 'one' | 'selected' | 'online' | 'freelance' | 'all';
export type AudienceWord = 'all' | 'online' | 'freelance' | 'selected';

export const AUDIENCE_OPTIONS: readonly { value: FormAudience; label: string }[] = [
  { value: 'one', label: 'One agency' },
  { value: 'selected', label: 'Several agencies' },
  { value: 'online', label: 'Online agencies' },
  { value: 'freelance', label: 'Freelance agencies' },
  { value: 'all', label: 'Every active agency' },
];

/** The choices the server counts itself - nothing is picked on the page for them. */
export function isGroupAudience(a: FormAudience): a is 'online' | 'freelance' | 'all' {
  return a === 'online' || a === 'freelance' || a === 'all';
}

/** What the preview and the bulk create are sent: the word, and ids only for a selection. */
export function audienceBody(a: Exclude<FormAudience, 'one'>, picked: readonly { id: string }[]): { audience: AudienceWord; agencyIds?: string[] } {
  return a === 'selected' ? { audience: 'selected', agencyIds: picked.map((x) => x.id) } : { audience: a };
}

/** What a group means, said before anybody presses Save. */
export const AUDIENCE_NOTE: Record<'online' | 'freelance' | 'all', string> = {
  all: 'Every active agency in the register, counted on the server when you save — not just the ones listed on this page.',
  online: 'Every active agency marked Online on its agency form, counted on the server when you save.',
  freelance: 'Every active agency whose type is Freelance, counted on the server when you save. Agencies with no type set are not included.',
};

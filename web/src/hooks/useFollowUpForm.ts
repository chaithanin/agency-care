import { useState } from 'react';
import { followUpFormOf, followUpMissing, isBlank, type FollowUpForm, type FollowUpView } from '../utils/followUp';

/**
 * The follow-up part of a report form. Until somebody changes it, it shows what is saved, so it fills
 * itself in when the saved one arrives after the form was drawn.
 */
export function useFollowUpForm(saved: FollowUpView | null | undefined, required: boolean) {
  const [edited, setEdited] = useState<FollowUpForm | null>(null);
  const start = followUpFormOf(saved, required);
  const value = edited ?? start;
  return {
    value,
    saved: saved ?? null,
    required,
    change: (part: Partial<FollowUpForm>) => setEdited({ ...value, ...part }),
    /** After a save: show what is saved again. */
    reset: () => setEdited(null),
    missing: followUpMissing(value, saved, required),
    dirty: JSON.stringify(value) !== JSON.stringify(start),
    /** What is posted with the report; nothing for a finished report that has no follow-up. */
    sent: isBlank(value) ? undefined : value,
  };
}
export type FollowUpFormState = ReturnType<typeof useFollowUpForm>;

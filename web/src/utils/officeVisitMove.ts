/**
 * Moving an office visit, or the next plan written on it, to another day or time from the Activity
 * Calendar (owner, 2026-12-15: "from the calendar we should be able to open the office visit, update
 * it, comment with @, make a task and move the date or time").
 *
 * The move is the visit's own edit, `PATCH /office-visits/:id`, which checks who may change it
 * (`assertOfficeVisitAccess`). Two things about that route decide what is sent:
 *
 *   - it works the visit's status out again on every save, and for an old customer it reads the
 *     purposes from what was SENT, not from what is stored. A patch with the date alone would turn a
 *     finished old-customer report back into "Checked In". So the visit's purposes go with every move.
 *   - a moved next plan moves its follow-up with it (the route's own "keep" step) - nothing extra here.
 *
 * This module imports nothing, so a test can load it.
 */

export type MoveWhat = 'visit' | 'next_plan';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** An instant as the Bangkok day and time a person reads it: { date: '2026-12-15', time: '14:30' }. */
export function bangkokDayTime(iso?: string | null): { date: string; time: string } {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return { date: '', time: '' };
  const date = d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
  const time = d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
  return { date, time: time === '24:00' ? '00:00' : time };
}

/**
 * What to send to move it, or the reason it cannot be sent. The visit needs a day and a time (it is an
 * instant); the next plan needs a day, and its time may be left empty, as on the visit form.
 */
export function movePatch(
  what: MoveWhat,
  v: { customerPurposes?: string[] | null },
  date: string,
  time: string,
): { patch: Record<string, unknown> } | { error: string } {
  const day = (date ?? '').trim();
  const at = (time ?? '').trim();
  if (!DAY.test(day)) return { error: 'Choose the new date' };
  const purposes = { customerPurposes: v.customerPurposes ?? [] };
  if (what === 'visit') {
    if (!TIME.test(at)) return { error: 'Choose the new time' };
    return { patch: { visitAt: `${day}T${at}:00+07:00`, ...purposes } };
  }
  if (at && !TIME.test(at)) return { error: 'The time is not a time of day' };
  return { patch: { nextVisitDate: day, nextVisitTime: at || null, ...purposes } };
}

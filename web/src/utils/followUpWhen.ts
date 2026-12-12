/**
 * The day and time a follow-up of a deal or a customer must have (owner, 2026-12-09, 53.jpg: "a task
 * cannot be made without a follow-up date"). The server decides: api/src/task/task-due.rules.ts. This
 * says the same before the button is pressed, so nobody is refused after filling in the form.
 */

/** A Bangkok day (yyyy-mm-dd) and time of day (hh:mm) as the instant it names, like the server's `dueAtOf`. */
export const bangkokInstant = (date: string, time: string): Date => new Date(`${date}T${time}:00+07:00`);

/** What still stops the follow-up, or '' when it can be saved. */
export function followUpWhenWhy(date: string, time: string, now: Date = new Date()): string {
  if (!date && !time) return 'Choose the follow-up date and time';
  if (!date) return 'Choose the follow-up date';
  if (!time) return 'Choose the follow-up time';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(bangkokInstant(date, '00:00').getTime())) return 'The follow-up date is not a real day';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return 'The follow-up time must be a time of day, such as 14:30';
  if (bangkokInstant(date, time).getTime() < Math.floor(now.getTime() / 60_000) * 60_000) return 'The follow-up must be now or later (Bangkok time)';
  return '';
}

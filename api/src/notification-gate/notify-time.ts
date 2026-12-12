/**
 * The time of day of a daily notification whose time can be changed on the Notification Center page
 * (`NotificationDef.defaultTime`). It is kept where every scheduled notification keeps its time:
 * `notification_settings.cron_time`, as "M H * * *". Pure.
 */

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "10 8 * * *" → "08:10". Null for anything that is not one time each day. */
export function timeOfCron(cron: string | null | undefined): string | null {
  const m = /^\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*\s*$/.exec(cron ?? '');
  if (!m) return null;
  const min = Number(m[1]);
  const hour = Number(m[2]);
  if (min > 59 || hour > 23) return null;
  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "08:10" → "10 8 * * *". Null for anything that is not a time of day. */
export function cronOfTime(time: string): string | null {
  const m = TIME.exec(time.trim());
  return m ? `${Number(m[2])} ${Number(m[1])} * * *` : null;
}

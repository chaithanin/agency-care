/**
 * Features that can be turned off without a code change (owner, 2026-10-26).
 *
 * The first one is respond.io: "I don't want respond.io data showing on the site for now — hide it
 * on every page." Hidden, not deleted. Since 2026-12-08 it is shown again, and hiding it also stops the
 * sync; turned back on, that reads every message from where it stopped, so there is no gap.
 *
 * An env var rather than a row in the database, because that is how every other switch in this
 * codebase works — `WORKFLOW_AUTOMATION_DISABLED`, `APPOINTMENT_ALARM_DISABLED`,
 * `SUREMDM_SYNC_DISABLED` — and one more mechanism to remember is worse than one more deploy. The
 * cost is honest: showing it again needs a deploy.
 */

/** True when respond.io data must not appear anywhere on the site. */
export function respondIoHidden(env: Record<string, string | undefined> = process.env): boolean {
  return env.RESPONDIO_HIDDEN === 'true';
}

export interface FeatureFlags {
  /** False when respond.io is hidden. The web reads this and hides every surface that shows it. */
  respondIo: boolean;
  /**
   * The Omnichannel Overview reads a MIX — respond.io's mirror tables for message volumes, and our
   * own `line_contacts`, `broadcasts` and `bookings` beside them. Hiding respond.io therefore hides
   * this tab too, and that hides our own LINE and broadcast figures with it. That is the deliberate
   * cost of the quick hide: over-hiding for a few days is recoverable, showing data somebody asked
   * to have hidden is not. Separating the two halves is a bigger change and can follow.
   */
  omnichannel: boolean;
}

/** One payload, sent on `/auth/me`, so the web never has to guess what is switched off. */
export function featureFlags(env: Record<string, string | undefined> = process.env): FeatureFlags {
  const rio = !respondIoHidden(env);
  return { respondIo: rio, omnichannel: rio };
}

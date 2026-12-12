/**
 * Changing one's own password from the Profile page (owner, 2026-12-11: "let a user change the
 * password on the profile").
 *
 * The rules for the new password, kept apart so the page and the API say the same thing. The
 * current password is checked by the service against the stored hash; nothing here sees a hash.
 *
 *  - 8 to 128 characters. Logging in accepts 6 or more (LoginDto), so every password allowed here
 *    can be used to log in; the longer minimum applies to passwords people choose from now on.
 *  - Not only spaces, and not the same as the current one.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Why this new password cannot be used, or null when it can. */
export function newPasswordProblem(current: string, next: unknown): string | null {
  if (typeof next !== 'string' || !next.trim()) return 'Type a new password.';
  if (next.length < PASSWORD_MIN) return `The new password needs at least ${PASSWORD_MIN} characters.`;
  if (next.length > PASSWORD_MAX) return `The new password can have at most ${PASSWORD_MAX} characters.`;
  if (next === current) return 'The new password is the same as the current one.';
  return null;
}

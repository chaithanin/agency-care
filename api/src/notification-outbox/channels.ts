/**
 * Channel resolution (Baseline v1.0 · module 8) — pure functions.
 *
 * The effective channels for a user + event follow one precedence: the user's own
 * choice wins; failing that, the per-role default; failing that, the event's own
 * default. A channel the user cannot use (LINE without a linked account) is dropped
 * from the result even if selected, so a ticked-but-dead channel never silently
 * swallows a notification.
 */

export interface ChannelSet {
  system: boolean;
  line: boolean;
  email: boolean;
}

export interface ResolveInput {
  userPref?: ChannelSet | null;
  roleDefault?: ChannelSet | null;
  eventDefault: ChannelSet;
  /** capabilities of the target — LINE needs a linked account, email needs an address */
  canLine: boolean;
  canEmail: boolean;
}

/** The channels a notification actually goes to, after precedence and capability. */
export function resolveChannels(input: ResolveInput): ChannelSet {
  const chosen = input.userPref ?? input.roleDefault ?? input.eventDefault;
  return {
    system: !!chosen.system, // System (in-app) is always deliverable
    line: !!chosen.line && input.canLine,
    email: !!chosen.email && input.canEmail,
  };
}

/**
 * Who controls notifications (owner's rule, 2026-09-22): only administrators and super admins (IT)
 * may switch notifications on or off — the company-wide switches, the per-role defaults, and their
 * own personal choices. Everyone else, managers included, receives what the company switches decide;
 * any personal choice they saved earlier is kept in the table but no longer applied.
 */
export const NOTIFICATION_ADMIN_ROLES = ['admin', 'super_admin'];

export function canManageNotifications(role?: string | null): boolean {
  return !!role && NOTIFICATION_ADMIN_ROLES.includes(role);
}

/** A saved personal choice counts only for someone who is allowed to make one. */
export function applicablePref<T>(pref: T | null | undefined, role?: string | null): T | null {
  return pref && canManageNotifications(role) ? pref : null;
}

export function channelList(c: ChannelSet): string[] {
  return [c.system && 'system', c.line && 'line', c.email && 'email'].filter(Boolean) as string[];
}

/** Which of a user's selected channels are unusable right now — surfaced in the UI. */
export function unavailableChannels(chosen: ChannelSet, canLine: boolean, canEmail: boolean): string[] {
  const out: string[] = [];
  if (chosen.line && !canLine) out.push('line');
  if (chosen.email && !canEmail) out.push('email');
  return out;
}

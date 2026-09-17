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

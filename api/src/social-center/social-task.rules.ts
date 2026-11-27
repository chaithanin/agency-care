/**
 * Social Center publishing tasks (2026-11-27, phase 3). Pure rules.
 *
 * One approved post prepared for N accounts = N tasks, one per account. For a personal account a
 * task is published by a PERSON: the system shows them the caption, the media and the steps, and
 * they confirm. "Confirmed" is that person's word, recorded with their name and the time and the
 * post's link - never shown as if Meta had checked it. Only an official API task (phase 5) can be
 * "Published (verified by Meta)".
 */

export const TASK_STATUSES = ['ready', 'in_progress', 'confirmed', 'failed', 'cancelled', 'queued', 'published'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** The words people see for each status - the brief's own list, and the API pair kept apart. */
export const STATUS_LABEL: Record<TaskStatus, string> = {
  ready: 'Ready for manual publishing',
  in_progress: 'In progress',
  confirmed: 'User-confirmed published',
  failed: 'Failed - needs attention',
  cancelled: 'Cancelled',
  queued: 'Queued for Meta',
  published: 'Published (verified by Meta)',
};

export type TaskAction = 'start' | 'confirm' | 'fail' | 'cancel' | 'reopen';

/** Which statuses each action may start from. Anything else is refused, in words. */
const FROM: Record<TaskAction, readonly TaskStatus[]> = {
  start: ['ready'],
  confirm: ['ready', 'in_progress'],
  fail: ['ready', 'in_progress'],
  cancel: ['ready', 'in_progress', 'failed', 'queued'],
  reopen: ['confirmed', 'failed', 'cancelled'],
};
const TO: Record<TaskAction, TaskStatus> = { start: 'in_progress', confirm: 'confirmed', fail: 'failed', cancel: 'cancelled', reopen: 'ready' };

export function transition(mode: string, status: string, action: TaskAction): { to: TaskStatus } | { refused: string } {
  if (mode === 'official' && ['start', 'confirm', 'fail', 'reopen'].includes(action)) {
    return { refused: 'This account is published through Meta; nobody confirms it by hand' };
  }
  if (!(FROM[action] as readonly string[]).includes(status)) {
    return { refused: `A task that is ${STATUS_LABEL[status as TaskStatus] ?? status} cannot be ${({ start: 'started', confirm: 'confirmed', fail: 'marked failed', cancel: 'cancelled', reopen: 'reopened' } as const)[action]}` };
  }
  return { to: TO[action] };
}

/** Hosts a post link may be on, per platform. */
const POST_HOSTS: Record<string, string[]> = {
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'fb.watch'],
  instagram: ['instagram.com', 'www.instagram.com'],
};

/** The link a person gives when they confirm: required (owner, 27 Nov), https, on the task's platform. */
export function evidenceProblem(platform: string, url: unknown): string | null {
  const s = typeof url === 'string' ? url.trim() : '';
  if (!s) return 'Paste the link to the post you published';
  let u: URL;
  try { u = new URL(s); } catch { return 'That is not a link'; }
  if (u.protocol !== 'https:') return 'The link must start with https://';
  if (!(POST_HOSTS[platform] ?? []).includes(u.hostname.toLowerCase())) return `The link must be a ${platform === 'instagram' ? 'Instagram' : 'Facebook'} post link`;
  if (u.pathname === '/' || u.pathname === '') return 'Paste the link to the post itself, not the home page';
  return null;
}

/** Where the person goes to publish: the account's own page, else the platform. */
export function openUrl(platform: string, profileUrl: string | null): string {
  return profileUrl || (platform === 'instagram' ? 'https://www.instagram.com/' : 'https://www.facebook.com/');
}

/** The steps shown with every task, per platform. */
export function stepsFor(platform: string): string[] {
  if (platform === 'instagram') {
    return [
      'Open Instagram on the phone or computer where this account is already signed in.',
      'Download the photos or videos below and add them to a new post in the same order.',
      'Copy the caption below and paste it in. The hashtags are already at the end.',
      'Share the post, open it, and copy its link (… menu, then Copy link).',
      'Come back here, paste the link and press Confirm published.',
    ];
  }
  return [
    'Open Facebook where this profile is already signed in.',
    'Start a new post on the profile and add the photos or videos below, in the same order.',
    'Copy the text below and paste it in. The hashtags are already at the end.',
    'Post it, open the post, and copy its link (click the time under the name, then copy the address).',
    'Come back here, paste the link and press Confirm published.',
  ];
}

/** Counts by status, for a batch or a report, with the brief's four headline numbers. */
export function tally(statuses: string[]) {
  const by = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  for (const s of statuses) if (s in by) by[s as TaskStatus] += 1;
  return {
    total: statuses.length, byStatus: by,
    completed: by.confirmed + by.published,
    pending: by.ready + by.in_progress + by.queued,
    needsAttention: by.failed,
    cancelled: by.cancelled,
  };
}

/** One row of the export, the columns in the order people read them. */
export const EXPORT_COLUMNS = ['Account', 'Platform', 'Type', 'Assigned to', 'Intended', 'Status', 'Confirmed by', 'Confirmed at', 'Post link', 'Problem'] as const;

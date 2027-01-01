import type { Status } from './contentPlanner';

/**
 * The stages of the work, as each section box of the Marketing reports shows them (owner, 2027-01-02,
 * on the Post / Design / Video boxes: "fix the meaning of title of the stage of the work in each box
 * like as here - Creative briefs - pending creative - Waiting approve - ready and approve - published -
 * report of post published link to social media"; then "For approval", the word of the item's strip).
 *
 * The planner's own statuses, in the order work moves (BOARD in contentPlanner.ts), grouped into the
 * owner's six words:
 *   Creative brief    draft                          the brief and copy are being written
 *   Pending creative  copy ready, changes asked      the design is being made, or made again
 *   For approval      design ready, waiting approval the work is done and wants its yes
 *   Ready & approved  approved                       approved, not out yet
 *   Published         published in the dates         it went out
 *   Post report       published, with its link       the post itself, on the social media
 * Every status of an open item is in exactly one of the first four, so the four add up to all open
 * work. No React here, so the rules can be tested on their own.
 */
export type StageKey = 'brief' | 'creative' | 'approval' | 'ready' | 'published' | 'postReport';

export interface Stage { key: StageKey; label: string; hint: string; statuses?: readonly Status[] }

export const WORK_STAGES: readonly Stage[] = [
  { key: 'brief', label: 'Creative brief', hint: 'The brief and copy are being written', statuses: ['draft'] },
  { key: 'creative', label: 'Pending creative', hint: 'Copy is ready: the design is being made, or changed after comments', statuses: ['copy_ready', 'changes_asked'] },
  { key: 'approval', label: 'For approval', hint: 'The design is done and waits for its approval', statuses: ['design_ready', 'waiting_approval'] },
  { key: 'ready', label: 'Ready & approved', hint: 'Approved, waiting for its day to go out', statuses: ['approved'] },
  { key: 'published', label: 'Published', hint: 'Went out in these dates' },
  { key: 'postReport', label: 'Post report', hint: 'The posts that went out, each with its link on the social media' },
];

export interface StageItem { id: string; status: Status; publishedUrl?: string | null }

/**
 * The items of each stage: the four open stages from the section's open items, by their status now;
 * Published from the items that went out in the dates; Post report, those of them with a link.
 */
export function stageLists(open: readonly string[], posted: readonly string[], items: Record<string, StageItem | undefined>): Record<StageKey, string[]> {
  const inStage = (statuses: readonly Status[]) => open.filter((id) => { const it = items[id]; return !!it && statuses.includes(it.status); });
  const out = {} as Record<StageKey, string[]>;
  for (const s of WORK_STAGES) if (s.statuses) out[s.key] = inStage(s.statuses);
  out.published = [...posted];
  out.postReport = posted.filter((id) => postLinks(items[id]?.publishedUrl).length > 0);
  return out;
}

/**
 * The links of what went out. One card may carry several, one per line or split by spaces or commas
 * (api publishedLinks, owner 2027-01-01), each once; only web addresses, so a link typed wrong is not
 * offered as one.
 */
export function postLinks(raw: string | null | undefined): string[] {
  const parts = (raw ?? '').split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^https?:\/\/\S+$/i.test(x));
  return [...new Set(parts)];
}

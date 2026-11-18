/**
 * Files chosen on a request that does not exist yet - pure, so it can be tested.
 *
 * Asked for 2026-11-18 from the New Marketing Material Request form, which said "Save the request
 * first ... documents are attached on it": "สามารถแนบไฟล์รูปได้" - let me attach pictures here.
 *
 * Files are stored against a record's id, and a new request has none until it is saved. So the
 * form KEEPS what is chosen, and uploads it the moment the save returns an id. Nothing is sent
 * before the request exists; nothing chosen is dropped without saying so.
 *
 * The limits are the server's (attachments.rules.ts): 20 MB a file, 20 files a record. Checked
 * here too, so a file that would be refused is refused while the person is still holding it,
 * not after the request has been saved without it.
 */

export const PENDING_MAX_MB = 20;
export const PENDING_MAX_FILES = 20;

export interface PendingLike { name: string; size: number; type?: string }

/** Why this file cannot be added to what is already chosen - or '' when it can. */
export function pendingFileProblem(file: PendingLike, chosen: PendingLike[]): string {
  if (!file.size) return `${file.name} is empty`;
  if (file.size > PENDING_MAX_MB * 1024 * 1024) return `${file.name} is over ${PENDING_MAX_MB} MB`;
  if (chosen.length >= PENDING_MAX_FILES) return `Up to ${PENDING_MAX_FILES} files per request`;
  if (chosen.some((c) => c.name === file.name && c.size === file.size)) return `${file.name} is already chosen`;
  return '';
}

/** Add what can be added, and say what could not. Never throws away what was already chosen. */
export function addPending<T extends PendingLike>(chosen: T[], incoming: T[]): { chosen: T[]; refused: string[] } {
  const next = [...chosen];
  const refused: string[] = [];
  for (const f of incoming) {
    const problem = pendingFileProblem(f, next);
    if (problem) refused.push(problem);
    else next.push(f);
  }
  return { chosen: next, refused };
}

/** A picture is shown as one; anything else by its name. */
export const isPicture = (f: { type?: string; name: string }) =>
  (f.type ?? '').startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name);

export const prettySize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/**
 * What to tell the person once the request is saved and its files have been sent. The request is
 * saved either way: a file that failed is named, so it can be attached again from the request.
 */
export function uploadOutcome(sent: number, failed: string[]): { severity: 'success' | 'warning'; text: string } | null {
  if (!sent && !failed.length) return null;
  if (!failed.length) return { severity: 'success', text: `Saved with ${sent} ${sent === 1 ? 'file' : 'files'} attached` };
  return {
    severity: 'warning',
    text: `Saved, but ${failed.length} ${failed.length === 1 ? 'file was' : 'files were'} not attached: ${failed.join(', ')}. Attach ${failed.length === 1 ? 'it' : 'them'} again on the request.`,
  };
}

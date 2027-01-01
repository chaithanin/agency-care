import type { VisitPhoto } from '../api/visits';

/**
 * The photos on a Home feed card, as the server sends them (api home/feed-media.rules.ts): a public
 * url as it is, `attachment:<id>` for a plan's or a task's file (GET /attachments/file/:id), and
 * `office-visit:<visit id>:<path>` for an office visit's private photo (GET /visit-records/:id/photo).
 * The two private kinds are fetched with the reader's token; a stored path is never a link.
 */
const ATTACHMENT = 'attachment:';
const OFFICE_VISIT = 'office-visit:';

/** A file on a card that is not a picture (api home/feed-media.rules.ts FeedFile). */
export interface FeedFile {
  name: string;
  attachmentId?: string;
  url?: string;
  type?: string | null;
}

export function isPublicFeedPhoto(key: string): boolean {
  return !key.startsWith(ATTACHMENT) && !key.startsWith(OFFICE_VISIT);
}

/** One key as the photo the Visits page's viewer takes, with the visit its private path belongs to. */
export function feedPhotoOf(key: string): { visitId: string; photo: VisitPhoto } {
  if (key.startsWith(ATTACHMENT)) return { visitId: '', photo: { attachmentId: key.slice(ATTACHMENT.length) } };
  if (key.startsWith(OFFICE_VISIT)) {
    const rest = key.slice(OFFICE_VISIT.length);
    const at = rest.indexOf(':');
    // a visit id has no colon; the path is everything after it
    if (at > 0) return { visitId: rest.slice(0, at), photo: { path: rest.slice(at + 1) } };
  }
  return { visitId: '', photo: { url: key } };
}

/**
 * A card's photos for the viewer. A card shows the photos of one office visit at most, so its private
 * paths share one visit id; a plan's or a task's file names its own record.
 */
export function feedLightbox(keys: readonly string[]): { visitId: string; photos: VisitPhoto[] } {
  const parsed = keys.map(feedPhotoOf);
  return { visitId: parsed.find((p) => p.visitId)?.visitId ?? '', photos: parsed.map((p) => p.photo) };
}

/** Files to list on a card: each once, with a name. */
export function feedFiles(files: unknown): FeedFile[] {
  if (!Array.isArray(files)) return [];
  const seen = new Set<string>();
  const out: FeedFile[] = [];
  for (const f of files) {
    if (!f || typeof f !== 'object') continue;
    const { name, attachmentId, url, type } = f as FeedFile;
    const key = attachmentId ? `a:${attachmentId}` : url ? `u:${url}` : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: typeof name === 'string' && name.trim() ? name.trim() : 'File', attachmentId, url, type });
  }
  return out;
}

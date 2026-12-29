import { looksLikeImage, type PlanPhoto } from '../office-visit/visit-photos.rules';

/**
 * The photos and files on a Home feed card (owner, 2026-12-27, a phone screenshot of three cards
 * without one: "The photo of the activities need to show also here or the attached file").
 *
 * A card showed only the photos with a public url that its own row carried - an office visit's from
 * its form, a check-in's. Everything else was left out:
 *
 *   - an office visit's photos added on the Visits page are PRIVATE (`{ path }`, 2026-12-12), served
 *     only by GET /visit-records/:visitId/photo?path=, which checks the path belongs to that visit;
 *   - an "Updated an office visit" card carried no photos at all;
 *   - a plan keeps its photos in five places (visit-photos.rules.ts) and its files in `attachments`
 *     (private: GET /attachments/file/:id, the plan's own access rule) - no plan card showed any;
 *   - a task's files, also in `attachments`, and the photos of the activity a follow-up task came from.
 *
 * A card names the records whose photos and files it shows (`MediaRef`); the feed reads them once for
 * the cards on the page. `photos` stays a list of strings for the photo strip: a public url as it is,
 * or a key the page fetches with the reader's token. Files that are not pictures go to `files`.
 */

/** A record whose photos and files a card shows. */
export type MediaRef = { kind: 'plan' | 'task' | 'office_visit'; id: string };

/** A file on a card that is not a picture: opened through its endpoint, never by its storage path. */
export interface FeedFile {
  name: string;
  /** A file in `attachments`: GET /attachments/file/:id, which checks its record. */
  attachmentId?: string;
  /** A file with a public url (a conversation log's). */
  url?: string;
  type?: string | null;
}

/** The prefix of a private file in `attachments` (a plan's, a task's). */
export const ATTACHMENT_KEY = 'attachment:';
/** The prefix of an office visit's private photo: `office-visit:<visit id>:<object path>`. */
export const OFFICE_VISIT_KEY = 'office-visit:';

export const attachmentKey = (id: string) => `${ATTACHMENT_KEY}${id}`;
export const officeVisitKey = (visitId: string, path: string) => `${OFFICE_VISIT_KEY}${visitId}:${path}`;

/** A plan's photo as the strip takes it: its public url, or its file's key. */
export function planPhotoKey(p: PlanPhoto): string | null {
  if (p.attachmentId) return attachmentKey(p.attachmentId);
  const url = typeof p.url === 'string' ? p.url.trim() : '';
  return url || null;
}

/**
 * An office visit's `photos` as the strip takes them: the form's `{ url }` as it is, the Visits page's
 * private `{ path }` as a key - each once, the private path winning when an entry has both (the path
 * is the photo; a url beside it is the old public copy).
 */
export function officeVisitPhotoKeys(visitId: string, photos: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(photos)) return out;
  for (const p of photos) {
    const item = typeof p === 'string' ? { url: p } : p && typeof p === 'object' ? (p as { url?: unknown; path?: unknown }) : null;
    if (!item) continue;
    const path = typeof item.path === 'string' ? item.path.trim() : '';
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    const key = path ? officeVisitKey(visitId, path) : url;
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

/** A plan's files that are not pictures: its attachments and the files on its conversation log. */
export function planFiles(
  planId: string,
  rows: {
    attachments: { id: string; entityId: string; name: string; contentType?: string | null }[];
    conversations: { visitPlanId: string | null; attachments: unknown }[];
  },
): FeedFile[] {
  const out: FeedFile[] = [];
  for (const a of rows.attachments) {
    if (a.entityId !== planId || looksLikeImage({ contentType: a.contentType, name: a.name })) continue;
    out.push({ name: a.name, attachmentId: a.id, type: a.contentType ?? null });
  }
  for (const c of rows.conversations) {
    if (c.visitPlanId !== planId || !Array.isArray(c.attachments)) continue;
    for (const raw of c.attachments) {
      const f = raw && typeof raw === 'object' ? (raw as { url?: unknown; name?: unknown; type?: unknown }) : null;
      const url = typeof f?.url === 'string' ? f.url.trim() : '';
      const name = typeof f?.name === 'string' && f.name.trim() ? f.name.trim() : url.split('/').pop() || 'File';
      if (!url || looksLikeImage({ url, name })) continue;
      out.push({ name, url, type: typeof f?.type === 'string' ? f.type : null });
    }
  }
  return out;
}

/** A task's files: the pictures for the strip, the rest as files. */
export function taskMedia(
  taskId: string, attachments: { id: string; entityId: string; name: string; contentType?: string | null }[],
): { photos: string[]; files: FeedFile[] } {
  const photos: string[] = [];
  const files: FeedFile[] = [];
  for (const a of attachments) {
    if (a.entityId !== taskId) continue;
    if (looksLikeImage({ contentType: a.contentType, name: a.name })) photos.push(attachmentKey(a.id));
    else files.push({ name: a.name, attachmentId: a.id, type: a.contentType ?? null });
  }
  return { photos, files };
}

/** Each photo once, in order: the card's own first. */
export function mergePhotoKeys(...lists: (readonly string[] | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const list of lists) for (const k of list ?? []) if (k && !out.includes(k)) out.push(k);
  return out;
}

/** Each file once: by its attachment, else by its url. */
export function mergeFiles(...lists: (readonly FeedFile[] | null | undefined)[]): FeedFile[] {
  const seen = new Set<string>();
  const out: FeedFile[] = [];
  for (const list of lists) {
    for (const f of list ?? []) {
      const key = f.attachmentId ? `a:${f.attachmentId}` : f.url ? `u:${f.url}` : '';
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(f);
    }
  }
  return out;
}

/** The records a card names, each once. */
export function uniqueRefs(refs: readonly (MediaRef | null | undefined)[]): MediaRef[] {
  const seen = new Set<string>();
  const out: MediaRef[] = [];
  for (const r of refs) {
    if (!r?.id) continue;
    const k = `${r.kind}:${r.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

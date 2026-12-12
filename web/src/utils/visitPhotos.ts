import type { VisitPhoto, VisitRecord } from '../api/visits';

/**
 * The PHOTOS column of the Visits page (manager, 2026-12-12: "show the photos, clear, and let us add
 * one from here"). Kept apart from the page so the rules can be tested without a browser.
 *
 * A row's photos are of three kinds: a public url (check-in, work, Matrix, older office photos), a
 * private office-visit path served by `/visit-records/:id/photo`, and a plan's file served by
 * `/attachments/file/:id`. Each is named by one key, so the thumbnails and the lightbox agree on
 * which photo is which.
 */

/** How many thumbnails a row shows before the rest become "+N" — a table cell, not an album. */
export const ROW_THUMBS = 3;

/** The forms' own limit for an office visit (OfficeVisitDialog). A plan's work photos have none. */
export const OFFICE_VISIT_MAX_PHOTOS = 10;

/** What each upload accepts: the work-photo endpoint takes 8 MB, the private visit-photo one 20 MB. */
export const PLAN_PHOTO_MAX_MB = 8;
export const OFFICE_PHOTO_MAX_MB = 20;

/** One name per photo: the file's id, the private path, or the public url. Empty for a half-finished upload. */
export function photoKey(p: VisitPhoto | null | undefined): string {
  if (!p) return '';
  if (p.attachmentId) return `attachment:${p.attachmentId}`;
  if (p.path?.trim()) return `path:${p.path.trim()}`;
  return p.url?.trim() ?? '';
}

/** Each photo once and none blank, in the order the visit holds them — the list the lightbox walks. */
export function uniquePhotos(photos: readonly VisitPhoto[] | null | undefined): VisitPhoto[] {
  const seen = new Set<string>();
  const out: VisitPhoto[] = [];
  for (const p of photos ?? []) {
    const k = photoKey(p);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}

/** A photo an <img> can load as it is, with no token: a public url. */
export const isPublicPhoto = (p: VisitPhoto): boolean => !p.attachmentId && !p.path && !!p.url;

/** Whether the row offers "Add photo", and if it cannot take one more, why. */
export function addPhotoState(r: Pick<VisitRecord, 'source' | 'canAddPhoto' | 'photoCount'>): { show: boolean; full: boolean; why: string } {
  if (!r.canAddPhoto) return { show: false, full: false, why: '' };
  if (r.source === 'office_visit' && r.photoCount >= OFFICE_VISIT_MAX_PHOTOS) {
    return { show: true, full: true, why: `This visit already has ${OFFICE_VISIT_MAX_PHOTOS} photos, the most a visit holds.` };
  }
  return { show: true, full: false, why: '' };
}

/** How many of the chosen files the row can still take: all for a plan, up to the limit for an office visit. */
export function roomFor(r: Pick<VisitRecord, 'source' | 'photoCount'>, chosen: number): number {
  if (r.source !== 'office_visit') return chosen;
  return Math.max(0, Math.min(chosen, OFFICE_VISIT_MAX_PHOTOS - r.photoCount));
}

/** Why a chosen file cannot be sent, before it is: not a picture, or larger than that row's upload takes. */
export function fileProblem(file: { type?: string; size: number; name?: string }, source: VisitRecord['source']): string | null {
  if (!/^image\//i.test(file.type ?? '')) return `${file.name || 'That file'} is not a photo.`;
  const mb = source === 'office_visit' ? OFFICE_PHOTO_MAX_MB : PLAN_PHOTO_MAX_MB;
  if (file.size > mb * 1024 * 1024) return `${file.name || 'That photo'} is larger than ${mb} MB.`;
  return null;
}

/** The row after photos were added: an office visit returns its whole list, a plan one work photo at a time. */
export function withPhotos<T extends Pick<VisitRecord, 'photos' | 'photoCount'>>(r: T, photos: VisitPhoto[]): T {
  const all = uniquePhotos(photos);
  return { ...r, photos: all, photoCount: all.length };
}

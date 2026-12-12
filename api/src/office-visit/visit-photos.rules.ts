/**
 * The photos of a planned visit on the Visits page, and the rules for adding one there (manager,
 * 2026-12-12: "show the photos on the Visits page, and let us add a photo there").
 *
 * A plan keeps its photos in five places, none of which is the `photos` column an office visit has:
 *
 *   visit_photos          the check-in photos (public url), through visit_checkins.visit_plan_id
 *   visit_work_photos     the work photos (public url), uploaded from the plan or this page
 *   attachments           files on the plan (entity 'visit_plan'), PRIVATE: served only through
 *                         GET /attachments/file/:id, which checks the plan's own access rule
 *   agency_activity_marks the Agency Matrix cell the plan came from: its photo and the photos of
 *                         its pre-plan check. No key to the plan — matched like syncVisitPlan does,
 *                         by agency, seller, day and letter
 *   conversation_logs     the files on the plan's conversation log (public url)
 *
 * Until this, every plan row on the page said "no photos" whatever the seller had taken. Nothing
 * here reads the database: the service reads each source once for the whole page, and this file
 * decides which photo belongs to which plan, so the decision can be tested without one.
 */

export type PhotoSource = 'checkin' | 'work' | 'matrix' | 'attachment' | 'conversation';

/**
 * One photo as the Visits page receives it: a public `url`, or an `attachmentId` the page opens
 * through the attachments endpoint. A private storage path is never handed out for a plan.
 */
export interface PlanPhoto {
  url?: string;
  attachmentId?: string;
  name?: string | null;
  caption?: string | null;
  type?: string | null;
  size?: number | null;
  takenAt?: Date | string | null;
  source: PhotoSource;
}

const IMAGE_NAME = /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)(\?|#|$)/i;

/** A picture, by its declared type or, failing that, by its name — a PDF on a plan is not a photo. */
export function looksLikeImage(f: { contentType?: string | null; name?: string | null; url?: string | null }): boolean {
  if (f.contentType && /^image\//i.test(f.contentType)) return true;
  return [f.name, f.url].some((s) => typeof s === 'string' && IMAGE_NAME.test(s.trim()));
}

const PRE_CHECK_LABEL: Record<string, string> = { ads: 'Ads', promotion: 'Promotion', openClose: 'Open / Close' };

/** The photos of a Matrix pre-plan check: `{ ads|promotion|openClose: { done, photoUrl }, checkedAt }`. */
export function preCheckPhotos(preCheck: unknown): { url: string; label: string }[] {
  if (!preCheck || typeof preCheck !== 'object' || Array.isArray(preCheck)) return [];
  const out: { url: string; label: string }[] = [];
  for (const [key, item] of Object.entries(preCheck as Record<string, unknown>)) {
    const url = item && typeof item === 'object' ? (item as { photoUrl?: unknown }).photoUrl : null;
    if (typeof url === 'string' && url.trim()) out.push({ url: url.trim(), label: PRE_CHECK_LABEL[key] ?? key });
  }
  return out;
}

/**
 * The Matrix letters whose mark makes this plan: the reverse of `matrixToVisitAction` and of the
 * "visit bucket" in `matchByCanonicalActionType` (agency-matrix.service.ts). A visit plan comes from
 * its P or its V; a call plan from its C only — the P of a Call / Text plan carries no pre-check, and
 * the same day's P may well be a visit's, whose photos must not appear on the call.
 */
export function markLettersOfPlan(p: { actionType?: string | null }): string[] {
  const a = p.actionType ?? null;
  if (a === 'call' || a === 'visit_us' || a === 'bring_customer' || a === 'other') return [a];
  return ['plan', 'visit'];
}

/** A day as the key both tables share: both are @db.Date, read back as midnight UTC. */
export const dayText = (d: Date | string): string => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

export const markKey = (agencyId: string, employeeId: string, day: Date | string, letter: string): string =>
  `${agencyId}|${employeeId}|${dayText(day)}|${letter}`;

/** Each photo once: the same url from two sources (a mark photo that is also a work photo) is one photo. */
export function mergePhotos(parts: PlanPhoto[][]): PlanPhoto[] {
  const seen = new Set<string>();
  const out: PlanPhoto[] = [];
  for (const p of parts.flat()) {
    const url = typeof p.url === 'string' ? p.url.trim() : '';
    const key = p.attachmentId ? `att:${p.attachmentId}` : url ? `url:${url}` : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(url ? { ...p, url } : p);
  }
  return out;
}

export interface PlanForPhotos {
  id: string;
  agencyId: string;
  employeeId: string;
  planDate: Date | string;
  actionType?: string | null;
}

/** What the service read, once for the whole page. */
export interface PlanPhotoRows {
  checkins: { visitPlanId: string; photos: { url: string; phase?: string | null; takenAt?: Date | null }[] }[];
  work: { visitPlanId: string; url: string; caption?: string | null; takenAt?: Date | null }[];
  attachments: { id: string; entityId: string; name: string; contentType?: string | null; size?: number | null; createdAt?: Date | null }[];
  marks: { agencyId: string; employeeId: string; date: Date | string; activityType: string; photoUrl?: string | null; preCheck?: unknown; updatedAt?: Date | null }[];
  conversations: { visitPlanId: string | null; attachments: unknown; createdAt?: Date | null }[];
}

const PHASE_LABEL: Record<string, string> = {
  before: 'before', during: 'during', after: 'after', office: 'agency office', activity: 'activity', material: 'material',
};

/**
 * Every plan's photos, in the order a person took them: the check-in first, then the work photos,
 * the Matrix cell, the files on the plan and those on its conversation log.
 */
export function photosOfPlans(plans: PlanForPhotos[], rows: PlanPhotoRows): Map<string, PlanPhoto[]> {
  const byPlan = <T>(list: T[], id: (x: T) => string | null | undefined) => {
    const m = new Map<string, T[]>();
    for (const x of list) {
      const k = id(x);
      if (k) m.set(k, [...(m.get(k) ?? []), x]);
    }
    return m;
  };
  const checkins = byPlan(rows.checkins, (c) => c.visitPlanId);
  const work = byPlan(rows.work, (w) => w.visitPlanId);
  const files = byPlan(rows.attachments, (a) => a.entityId);
  const talks = byPlan(rows.conversations, (c) => c.visitPlanId);
  const marks = new Map(rows.marks.map((m) => [markKey(m.agencyId, m.employeeId, m.date, m.activityType), m]));

  const out = new Map<string, PlanPhoto[]>();
  for (const p of plans) {
    const checkin: PlanPhoto[] = (checkins.get(p.id) ?? []).flatMap((c) => c.photos).map((ph) => ({
      url: ph.url, caption: ph.phase ? `Check-in photo (${PHASE_LABEL[ph.phase] ?? ph.phase})` : 'Check-in photo',
      takenAt: ph.takenAt ?? null, source: 'checkin' as const,
    }));
    const workPhotos: PlanPhoto[] = (work.get(p.id) ?? []).map((w) => ({
      url: w.url, caption: w.caption?.trim() || 'Work photo', takenAt: w.takenAt ?? null, source: 'work' as const,
    }));
    const matrix: PlanPhoto[] = markLettersOfPlan(p).flatMap((letter) => {
      const m = marks.get(markKey(p.agencyId, p.employeeId, p.planDate, letter));
      if (!m) return [];
      return [
        ...(m.photoUrl ? [{ url: m.photoUrl, caption: 'Agency Matrix photo', takenAt: m.updatedAt ?? null, source: 'matrix' as const }] : []),
        ...preCheckPhotos(m.preCheck).map((x) => ({ url: x.url, caption: `Pre-plan check: ${x.label}`, takenAt: m.updatedAt ?? null, source: 'matrix' as const })),
      ];
    });
    const attached: PlanPhoto[] = (files.get(p.id) ?? [])
      .filter((a) => looksLikeImage({ contentType: a.contentType, name: a.name }))
      .map((a) => ({
        attachmentId: a.id, name: a.name, caption: a.name, type: a.contentType ?? null, size: a.size ?? null,
        takenAt: a.createdAt ?? null, source: 'attachment' as const,
      }));
    const logged: PlanPhoto[] = (talks.get(p.id) ?? []).flatMap((c) => (Array.isArray(c.attachments) ? c.attachments : [])
      .map((a) => (a && typeof a === 'object' ? a as { url?: unknown; name?: unknown } : {}))
      .filter((a): a is { url: string; name?: unknown } => typeof a.url === 'string' && looksLikeImage({ url: a.url, name: typeof a.name === 'string' ? a.name : null }))
      .map((a) => ({
        url: a.url, name: typeof a.name === 'string' ? a.name : null, caption: typeof a.name === 'string' && a.name ? a.name : 'Conversation log photo',
        takenAt: c.createdAt ?? null, source: 'conversation' as const,
      })));
    const all = mergePhotos([checkin, workPhotos, matrix, attached, logged]);
    if (all.length) out.set(p.id, all);
  }
  return out;
}

// ── Who entered a plan ──────────────────────────────────────────────────────────────────────────

/**
 * The plans the system makes, by the note their generator writes: the yearly plans of auto-assign
 * (`[Yearly 2026] Visit 1/4`, autoassign.service.ts) and the AI auto-plan of scheduling. Only these
 * read "System": a plan with no creator and no History row is otherwise left unsaid, not guessed.
 */
const SYSTEM_NOTES = [/^\[Yearly \d{4}\]/, /^AI auto-plan\b/];

export type PlannedBy = { kind: 'user'; userId: string } | { kind: 'system' } | null;

/**
 * Who entered a plan: `visit_plans.created_by_id` (2026-12-12 on); for an older plan, the user on its
 * History "create" row (`audit_logs`, entity 'visit_plan', entity_id = the plan); else "System" for a
 * generator's plan; else nothing.
 */
export function plannedByOf(p: { createdById?: string | null; note?: string | null }, auditUserId?: string | null): PlannedBy {
  if (p.createdById) return { kind: 'user', userId: p.createdById };
  if (auditUserId) return { kind: 'user', userId: auditUserId };
  const note = (p.note ?? '').trim();
  if (SYSTEM_NOTES.some((r) => r.test(note))) return { kind: 'system' };
  return null;
}

// ── Adding a photo to an office visit from the Visits page ──────────────────────────────────────

/** The forms' own limit (OfficeVisitDialog, AddVisitDialog: "up to 10 photos"). */
export const OFFICE_VISIT_MAX_PHOTOS = 10;

/**
 * Only a photo `POST /visit-records/photos` just stored: its folder, a generated name, nothing else.
 * A path from any other private folder (contracts, ID cards) is refused, so attaching a path to a
 * visit cannot become a way to read a file through that visit's photo endpoint.
 */
const VISIT_PHOTO_PATH = /^(local:)?visit-photos\/[A-Za-z0-9._-]+$/;

export interface AttachedPhoto { path: string; name: string; type: string; size: number | null; caption: string | null }

export function cleanAttachedPhoto(body: unknown): { photo: AttachedPhoto } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const path = typeof b.path === 'string' ? b.path.trim() : '';
  if (!path || !VISIT_PHOTO_PATH.test(path) || path.includes('..')) return { error: 'Upload the photo first, then add it to the visit.' };
  const type = typeof b.type === 'string' ? b.type.trim() : '';
  if (!/^image\/[a-z0-9.+-]+$/i.test(type)) return { error: 'Only a photo can be added here.' };
  const name = (typeof b.name === 'string' ? b.name.trim() : '').slice(0, 200) || 'photo';
  const size = typeof b.size === 'number' && Number.isFinite(b.size) && b.size >= 0 ? Math.round(b.size) : null;
  const caption = typeof b.caption === 'string' && b.caption.trim() ? b.caption.trim().slice(0, 500) : null;
  return { photo: { path, name, type, size, caption } };
}

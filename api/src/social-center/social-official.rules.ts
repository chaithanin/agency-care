/**
 * Official publishing to Facebook Pages and Instagram professional accounts (2026-11-27, Social
 * Center phase 5). Pure rules. Re-checked against Meta's developer documentation on 27 Nov 2026:
 *
 *  - Instagram publishes to PROFESSIONAL accounts only: a container (POST /{ig}/media with a public
 *    image_url, or media_type=REELS with video_url), then POST /{ig}/media_publish. A carousel is
 *    child containers (is_carousel_item=true), then a CAROUSEL container with `children`. JPEG is the
 *    only image format. A reel's container is polled (status_code) until FINISHED. Meta limits API
 *    posts per account per 24 hours - the page states both 100 and 50, so the live quota is asked
 *    (GET /{ig}/content_publishing_limit) instead of trusting either number.
 *  - A Facebook Page: POST /{page}/feed (message) for text; POST /{page}/photos (url, caption) for one
 *    photo; several photos uploaded with published=false then POST /{page}/feed with attached_media.
 *    A Page access token. Video to a Page is not built (it needs publish_video and a separate flow).
 *  - Nothing in Meta's API posts to a personal profile; a personal account is never 'official'.
 */
import { createHmac, timingSafeEqual } from 'crypto';
import type { MediaRef } from './social-post.rules';

/** The permissions official publishing needs on the system user's token. */
export const SOCIAL_PUBLISH_PERMISSIONS = ['pages_manage_posts', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish'] as const;

export type OfficialPlan =
  | { kind: 'fb_text' } | { kind: 'fb_photo' } | { kind: 'fb_photos' }
  | { kind: 'ig_image' } | { kind: 'ig_carousel' } | { kind: 'ig_reel' };

/** What will be sent for this platform and media, or why it cannot go through Meta. */
export function officialPlan(platform: string, media: MediaRef[]): { plan: OfficialPlan } | { problem: string } {
  const images = media.filter((m) => m.kind === 'image');
  const videos = media.filter((m) => m.kind === 'video');
  if (platform === 'facebook') {
    if (videos.length) return { problem: 'Video to a Facebook Page is not published through Meta here yet; post it by hand' };
    if (!images.length) return { plan: { kind: 'fb_text' } };
    return { plan: { kind: images.length === 1 ? 'fb_photo' : 'fb_photos' } };
  }
  if (platform === 'instagram') {
    if (!media.length) return { problem: 'Instagram needs a photo or a video' };
    if (videos.length && (videos.length > 1 || images.length)) return { problem: 'Through Meta, an Instagram post is either one video (a reel) or photos, not both' };
    if (videos.length) return { plan: { kind: 'ig_reel' } };
    if (images.some((m) => m.mime !== 'image/jpeg')) return { problem: 'Instagram takes only JPEG photos through Meta; replace the PNG, GIF or WebP files' };
    if (images.length > 10) return { problem: 'At most 10 photos in one Instagram post' };
    return { plan: { kind: images.length === 1 ? 'ig_image' : 'ig_carousel' } };
  }
  return { problem: 'Only Facebook and Instagram' };
}

/**
 * A link Meta's servers can fetch a file from for one hour, without a login. Signed with a server
 * secret, so it cannot be made up or extended; it names one file and its expiry, nothing else.
 */
export const MEDIA_LINK_TTL_MS = 60 * 60_000;
export function signMedia(fileId: string, expiresAt: number, secret: string): string {
  return createHmac('sha256', secret).update(`social-media:${fileId}:${expiresAt}`).digest('hex');
}
export function verifyMedia(fileId: string, exp: unknown, sig: unknown, secret: string, now = Date.now()): string | null {
  const e = Number(exp);
  if (!secret) return 'Not configured';
  if (!Number.isFinite(e) || e < now) return 'This link has expired';
  if (e > now + MEDIA_LINK_TTL_MS + 60_000) return 'This link is not valid';
  const want = Buffer.from(signMedia(fileId, e, secret), 'hex');
  const got = Buffer.from(typeof sig === 'string' && /^[0-9a-f]{64}$/.test(sig) ? sig : '', 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return 'This link is not valid';
  return null;
}

/** After a failure: try again later, at most 3 times, then it needs a person. */
export const MAX_OFFICIAL_ATTEMPTS = 3;
export const retryAfterMs = (attempts: number) => [5, 15, 45][Math.min(attempts, 3) - 1] * 60_000;

/** A reel's container: ready, still working, or failed (Meta's status_code). */
export function containerState(statusCode: unknown): 'ready' | 'wait' | 'failed' {
  const s = String(statusCode ?? '');
  if (s === 'FINISHED') return 'ready';
  if (s === 'IN_PROGRESS' || s === '') return 'wait';
  return 'failed'; // ERROR, EXPIRED, or anything we do not know
}

/** Meta's quota answer → is there room for one more post. Unknown = yes, Meta still refuses if not. */
export function quotaLeft(body: unknown): boolean {
  const d = (body as { data?: { quota_usage?: number; config?: { quota_total?: number } }[] } | null)?.data?.[0];
  if (!d || typeof d.quota_usage !== 'number' || typeof d.config?.quota_total !== 'number') return true;
  return d.quota_usage < d.config.quota_total;
}

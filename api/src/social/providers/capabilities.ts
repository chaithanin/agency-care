import { Platform, MediaItem, SocialError } from './social-provider.interface';

// Per-platform capability matrix + pre-flight validation. Numbers reflect published platform
// limits at time of writing and MUST be re-checked against official docs before go-live
// (see docs/social-media/SOCIAL_MEDIA_TROUBLESHOOTING.md). Validation runs BEFORE a job is enqueued
// so obviously-invalid targets fail fast with a clear reason instead of burning retries.

export interface PlatformCapability {
  text: boolean;            // supports a standalone text post
  image: boolean;
  video: boolean;
  requiresMedia: boolean;   // e.g. Instagram/TikTok can't post text-only
  maxTextChars: number;
  maxImages: number;
  imageMimes: string[];
  videoMimes: string[];
  maxImageMB: number;
  maxVideoMB: number;
  maxVideoSec: number;
}

export const CAPABILITIES: Record<Platform, PlatformCapability> = {
  facebook: {
    text: true, image: true, video: true, requiresMedia: false,
    maxTextChars: 63206, maxImages: 10,
    imageMimes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
    videoMimes: ['video/mp4', 'video/quicktime'],
    maxImageMB: 30, maxVideoMB: 1024, maxVideoSec: 7200,
  },
  instagram: {
    text: false, image: true, video: true, requiresMedia: true,
    maxTextChars: 2200, maxImages: 10,
    imageMimes: ['image/jpeg', 'image/png'],
    videoMimes: ['video/mp4', 'video/quicktime'],
    maxImageMB: 8, maxVideoMB: 300, maxVideoSec: 900,
  },
  tiktok: {
    text: false, image: true, video: true, requiresMedia: true,
    maxTextChars: 2200, maxImages: 35,
    imageMimes: ['image/jpeg', 'image/png', 'image/webp'],
    videoMimes: ['video/mp4', 'video/quicktime', 'video/webm'],
    maxImageMB: 20, maxVideoMB: 500, maxVideoSec: 600,
  },
  x: {
    text: true, image: true, video: true, requiresMedia: false,
    maxTextChars: 280, maxImages: 4,
    imageMimes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
    videoMimes: ['video/mp4'],
    maxImageMB: 5, maxVideoMB: 512, maxVideoSec: 140,
  },
};

/** Throws SocialError('INVALID_CONTENT' | 'INVALID_MEDIA') if this content can't go to this platform. */
export function validateForPlatform(platform: Platform, body: string, media: MediaItem[]): void {
  const cap = CAPABILITIES[platform];
  const images = media.filter((m) => m.kind === 'image');
  const videos = media.filter((m) => m.kind === 'video');

  if (cap.requiresMedia && media.length === 0) {
    throw new SocialError('INVALID_CONTENT', `${platform} requires at least one image or video.`, false,
      'Add an image or video before publishing to this platform.');
  }
  if (!cap.text && media.length === 0) {
    throw new SocialError('INVALID_CONTENT', `${platform} does not support text-only posts.`, false, 'Attach media.');
  }
  if ((body || '').length > cap.maxTextChars) {
    throw new SocialError('INVALID_CONTENT', `Text exceeds ${platform}'s ${cap.maxTextChars}-character limit.`, false,
      `Shorten the text to ${cap.maxTextChars} characters (use AI “Shorten”).`);
  }
  if (images.length && !cap.image) {
    throw new SocialError('INVALID_MEDIA', `${platform} does not support images here.`, false);
  }
  if (videos.length && !cap.video) {
    throw new SocialError('INVALID_MEDIA', `${platform} does not support video here.`, false);
  }
  if (images.length > cap.maxImages) {
    throw new SocialError('INVALID_MEDIA', `${platform} allows at most ${cap.maxImages} images.`, false);
  }
  for (const m of images) {
    if (m.mime && !cap.imageMimes.includes(m.mime)) {
      throw new SocialError('INVALID_MEDIA', `${m.mime} is not a supported image type on ${platform}.`, false,
        `Use ${cap.imageMimes.join(', ')}.`);
    }
  }
  for (const m of videos) {
    if (m.mime && !cap.videoMimes.includes(m.mime)) {
      throw new SocialError('INVALID_MEDIA', `${m.mime} is not a supported video type on ${platform}.`, false,
        `Upload ${cap.videoMimes.join(', ')}.`);
    }
    if (m.duration && m.duration > cap.maxVideoSec) {
      throw new SocialError('INVALID_MEDIA', `Video is longer than ${platform}'s ${cap.maxVideoSec}s limit.`, false,
        `Trim the video to ${cap.maxVideoSec}s.`);
    }
  }
}

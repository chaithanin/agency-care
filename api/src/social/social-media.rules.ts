/**
 * Social media files (2026-11-27, Social Media Management Center phase 0).
 *
 * Before: uploads went to the PUBLIC bucket, up to 200 MB, with whatever type the browser claimed.
 * Now: the private bucket, read back through an auth-gated route, and the type is decided by the
 * file's first bytes - a renamed .exe is not an image because its name says .jpg.
 */

export type SniffedKind = 'image' | 'video';
export interface Sniffed { kind: SniffedKind; mime: string; ext: string }

export const IMAGE_MAX_MB = 20;
export const VIDEO_MAX_MB = 200;

const starts = (b: Buffer, bytes: number[], at = 0) => b.length >= at + bytes.length && bytes.every((x, i) => b[at + i] === x);
const ascii = (b: Buffer, at: number, s: string) => b.length >= at + s.length && b.toString('latin1', at, at + s.length) === s;

/** What the bytes are, or null when they are not an image or video we accept. */
export function sniffMedia(b: Buffer): Sniffed | null {
  if (starts(b, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'image', mime: 'image/png', ext: 'png' };
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  if (ascii(b, 4, 'ftyp')) {
    const brand = b.toString('latin1', 8, 12);
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
    if (/^(heic|heix|mif1|msf1)$/.test(brand)) return null; // HEIC photos: the platforms do not take them
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  return null;
}

/** Why this upload is refused, or null. */
export function mediaProblem(size: number, s: Sniffed | null): string | null {
  if (!s) return 'Only JPEG, PNG, GIF or WebP images and MP4, MOV or WebM videos can be uploaded';
  const max = s.kind === 'image' ? IMAGE_MAX_MB : VIDEO_MAX_MB;
  if (size > max * 1024 * 1024) return `${s.kind === 'image' ? 'An image' : 'A video'} can be at most ${max} MB`;
  return null;
}

/** The path the page reads a file back from (relative to /api). */
export const mediaUrl = (id: string) => `/social/media/${id}`;

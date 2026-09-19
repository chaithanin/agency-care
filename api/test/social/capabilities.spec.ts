import 'reflect-metadata';
import { validateForPlatform } from '../../src/social/providers/capabilities';
import { SocialError, MediaItem } from '../../src/social/providers/social-provider.interface';

const img = (mime = 'image/jpeg'): MediaItem => ({ url: 'https://x/i.jpg', mime, kind: 'image' });
const vid = (mime = 'video/mp4', duration = 30): MediaItem => ({ url: 'https://x/v.mp4', mime, kind: 'video', duration });

function code(fn: () => void): string | undefined {
  try { fn(); return undefined; } catch (e) { return e instanceof SocialError ? e.code : 'OTHER'; }
}

describe('capabilities.validateForPlatform', () => {
  it('allows a text-only post on Facebook and X', () => {
    expect(code(() => validateForPlatform('facebook', 'hello', []))).toBeUndefined();
    expect(code(() => validateForPlatform('x', 'hello', []))).toBeUndefined();
  });

  it('rejects a text-only post on Instagram (requires media)', () => {
    expect(code(() => validateForPlatform('instagram', 'hello', []))).toBe('INVALID_CONTENT');
  });

  it('rejects a text-only post on TikTok (requires media)', () => {
    expect(code(() => validateForPlatform('tiktok', 'hello', []))).toBe('INVALID_CONTENT');
  });

  it('enforces the X 280-character limit', () => {
    expect(code(() => validateForPlatform('x', 'a'.repeat(281), []))).toBe('INVALID_CONTENT');
    expect(code(() => validateForPlatform('x', 'a'.repeat(280), []))).toBeUndefined();
  });

  it('rejects an unsupported image mime', () => {
    expect(code(() => validateForPlatform('facebook', 'hi', [img('image/tiff')]))).toBe('INVALID_MEDIA');
  });

  it('rejects a video longer than the platform limit (X = 140s)', () => {
    expect(code(() => validateForPlatform('x', 'hi', [vid('video/mp4', 200)]))).toBe('INVALID_MEDIA');
    expect(code(() => validateForPlatform('x', 'hi', [vid('video/mp4', 120)]))).toBeUndefined();
  });

  it('rejects too many images (X = max 4)', () => {
    expect(code(() => validateForPlatform('x', 'hi', [img(), img(), img(), img(), img()]))).toBe('INVALID_MEDIA');
  });

  it('accepts a valid Instagram image post', () => {
    expect(code(() => validateForPlatform('instagram', 'nice', [img('image/jpeg')]))).toBeUndefined();
  });
});

import 'reflect-metadata';
import { SocialPostService } from '../../src/social/social-post.service';

const t = (...statuses: string[]) => statuses.map((status) => ({ status }));

describe('SocialPostService.deriveStatus (partial-success logic)', () => {
  it('empty targets → draft', () => {
    expect(SocialPostService.deriveStatus([])).toBe('draft');
  });
  it('all success → published', () => {
    expect(SocialPostService.deriveStatus(t('success', 'success'))).toBe('published');
  });
  it('mix of success + failed → partially_published', () => {
    expect(SocialPostService.deriveStatus(t('success', 'failed', 'success'))).toBe('partially_published');
  });
  it('all failed → failed', () => {
    expect(SocialPostService.deriveStatus(t('failed', 'failed'))).toBe('failed');
  });
  it('any in-flight target → processing', () => {
    expect(SocialPostService.deriveStatus(t('success', 'pending'))).toBe('processing');
    expect(SocialPostService.deriveStatus(t('retrying', 'failed'))).toBe('processing');
    expect(SocialPostService.deriveStatus(t('processing'))).toBe('processing');
  });
  it('all cancelled → cancelled', () => {
    expect(SocialPostService.deriveStatus(t('cancelled', 'cancelled'))).toBe('cancelled');
  });
});

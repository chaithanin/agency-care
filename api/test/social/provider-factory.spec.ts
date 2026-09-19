import 'reflect-metadata';
import { ProviderFactory } from '../../src/social/providers/provider.factory';
import { MockProvider } from '../../src/social/providers/mock.provider';
import { FacebookProvider } from '../../src/social/providers/facebook.provider';

const KEYS = ['SOCIAL_MEDIA_MOCK_MODE', 'SOCIAL_REAL_FACEBOOK', 'SOCIAL_FB_CLIENT_ID', 'SOCIAL_FB_CLIENT_SECRET'];

describe('ProviderFactory', () => {
  let saved: Record<string, string | undefined>;
  beforeEach(() => { saved = {}; KEYS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; }); });
  afterEach(() => { KEYS.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]!; }); });

  it('defaults to MOCK when SOCIAL_MEDIA_MOCK_MODE is unset', () => {
    const f = new ProviderFactory();
    expect(f.get('facebook')).toBeInstanceOf(MockProvider);
    expect(f.modeOf('facebook')).toBe('mock');
    expect(f.isLive('facebook')).toBe(false);
  });

  it('stays MOCK when mock=false but the platform has no credentials', () => {
    process.env.SOCIAL_MEDIA_MOCK_MODE = 'false';
    const f = new ProviderFactory();
    expect(f.isLive('facebook')).toBe(false);
    expect(f.get('facebook')).toBeInstanceOf(MockProvider);
  });

  it('goes LIVE when mock=false and credentials are present', () => {
    process.env.SOCIAL_MEDIA_MOCK_MODE = 'false';
    process.env.SOCIAL_FB_CLIENT_ID = 'id';
    process.env.SOCIAL_FB_CLIENT_SECRET = 'secret';
    const f = new ProviderFactory();
    expect(f.isLive('facebook')).toBe(true);
    expect(f.get('facebook')).toBeInstanceOf(FacebookProvider);
    expect(f.modeOf('facebook')).toBe('live');
  });

  it('per-platform override can force MOCK even with credentials', () => {
    process.env.SOCIAL_MEDIA_MOCK_MODE = 'false';
    process.env.SOCIAL_FB_CLIENT_ID = 'id';
    process.env.SOCIAL_FB_CLIENT_SECRET = 'secret';
    process.env.SOCIAL_REAL_FACEBOOK = 'false';
    const f = new ProviderFactory();
    expect(f.isLive('facebook')).toBe(false);
  });
});

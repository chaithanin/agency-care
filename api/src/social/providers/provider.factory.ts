import { Injectable, Logger } from '@nestjs/common';
import { Platform, SocialProvider } from './social-provider.interface';
import { MockProvider } from './mock.provider';
import { FacebookProvider } from './facebook.provider';
import { InstagramProvider } from './instagram.provider';
import { TikTokProvider } from './tiktok.provider';
import { XProvider } from './x.provider';

// Chooses the adapter per platform:
//   - SOCIAL_MEDIA_MOCK_MODE=true            → always mock (safe default for dev/QA)
//   - a platform without configured secrets  → mock (so partially-configured setups still work)
//   - otherwise                              → the real adapter
// A per-platform override lets you go live one platform at a time, e.g. SOCIAL_REAL_FACEBOOK=true.
@Injectable()
export class ProviderFactory {
  private readonly logger = new Logger(ProviderFactory.name);
  private readonly real: Record<Platform, SocialProvider> = {
    facebook: new FacebookProvider(),
    instagram: new InstagramProvider(),
    tiktok: new TikTokProvider(),
    x: new XProvider(),
  };
  private readonly mock: Record<Platform, SocialProvider> = {
    facebook: new MockProvider('facebook'),
    instagram: new MockProvider('instagram'),
    tiktok: new MockProvider('tiktok'),
    x: new MockProvider('x'),
  };

  private globalMock(): boolean {
    return String(process.env.SOCIAL_MEDIA_MOCK_MODE ?? 'true').toLowerCase() === 'true';
  }

  /** True when this platform will hit the REAL API (not mock). */
  isLive(platform: Platform): boolean {
    if (this.globalMock()) return false;
    const override = process.env[`SOCIAL_REAL_${platform.toUpperCase()}`];
    if (override != null && override.toLowerCase() !== 'true') return false;
    return this.real[platform].isConfigured();
  }

  get(platform: Platform): SocialProvider {
    return this.isLive(platform) ? this.real[platform] : this.mock[platform];
  }

  /** For the dashboard/status UI. */
  modeOf(platform: Platform): 'live' | 'mock' {
    return this.isLive(platform) ? 'live' : 'mock';
  }
}

// Provider abstraction for every social platform. One adapter per platform implements this;
// the publish worker and OAuth controller depend ONLY on this interface (open/closed — adding
// LinkedIn/YouTube later means a new adapter, no core changes).

export type Platform = 'facebook' | 'instagram' | 'tiktok' | 'x';
export const PLATFORMS: Platform[] = ['facebook', 'instagram', 'tiktok', 'x'];

/** Stable error taxonomy so the worker knows what is retryable. */
export type SocialErrorCode =
  | 'AUTH_ERROR'
  | 'TOKEN_EXPIRED'
  | 'RATE_LIMIT'
  | 'INVALID_MEDIA'
  | 'INVALID_CONTENT'
  | 'PERMISSION_DENIED'
  | 'PLATFORM_ERROR'
  | 'NETWORK_ERROR'
  | 'NOT_CONFIGURED'
  | 'UNKNOWN_ERROR';

export class SocialError extends Error {
  constructor(
    public code: SocialErrorCode,
    message: string,
    public retryable: boolean,
    /** Optional human "what to do" hint surfaced to the user. */
    public action?: string,
  ) {
    super(message);
    this.name = 'SocialError';
  }
}

export interface MediaItem {
  url: string;            // public URL (GCS) the platform can fetch
  mime: string;
  kind: 'image' | 'video';
  width?: number;
  height?: number;
  duration?: number;      // seconds, for video
  bucket?: string;
  path?: string;
}

/** Minimal token bundle a provider needs to act on behalf of an account. Decrypted just-in-time. */
export interface AccountAuth {
  accountRef: string;     // page id / ig user id / tiktok open id / x user id
  accessToken: string;
  refreshToken?: string;
  meta?: Record<string, unknown>;
}

export interface PublishInput {
  body: string;
  media: MediaItem[];
  auth: AccountAuth;
  /** Idempotency guard passed to platforms that support it. */
  idempotencyKey?: string;
}

export interface PublishResult {
  remotePostId: string;
  remoteUrl?: string;
}

export interface OAuthStartResult {
  url: string;
  state: string;
  codeVerifier?: string;  // PKCE
}

export interface OAuthCallbackResult {
  accountRef: string;
  accountName: string;
  username?: string;
  profileImageUrl?: string;
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt?: Date;
  scopes: string[];
  meta?: Record<string, unknown>;
}

export interface AnalyticsResult {
  impressions?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  views?: number;
  clicks?: number;
  raw?: Record<string, unknown>;
}

export interface SocialProvider {
  readonly platform: Platform;
  /** True when the platform's client id/secret are configured (else only mock works). */
  isConfigured(): boolean;

  buildAuthorizeUrl(redirectUri: string): OAuthStartResult;
  exchangeCode(code: string, redirectUri: string, codeVerifier?: string): Promise<OAuthCallbackResult>;
  refreshToken(auth: AccountAuth): Promise<Partial<OAuthCallbackResult>>;
  validateConnection(auth: AccountAuth): Promise<boolean>;

  publishPost(input: PublishInput): Promise<PublishResult>;
  getAnalytics(auth: AccountAuth, remotePostId: string): Promise<AnalyticsResult>;
}

/**
 * Social Center posts (2026-11-27, phase 2). Pure rules.
 *
 * One master post → text for Facebook and for Instagram → optionally text for one account. What an
 * account finally shows is the most specific text there is, and the same for its hashtags. A post is
 * checked for every platform it is meant for before it can go for approval.
 */

export const POST_PLATFORMS = ['facebook', 'instagram'] as const;
export type PostPlatform = (typeof POST_PLATFORMS)[number];

/** Each platform's own limits, as Meta documents them for posts and captions. */
export const LIMITS: Record<PostPlatform, { text: number; hashtags: number; needsMedia: boolean; maxMedia: number }> = {
  facebook: { text: 63_206, hashtags: 30, needsMedia: false, maxMedia: 10 },
  instagram: { text: 2_200, hashtags: 30, needsMedia: true, maxMedia: 10 },
};

export interface MediaRef { id: string; url: string; mime: string; kind: 'image' | 'video'; name?: string | null }
export interface Variant { platform: PostPlatform; accountId: string; body: string | null; hashtags: string | null }
export interface PostContent { body: string; hashtags: string | null; platforms: PostPlatform[]; media: MediaRef[] }

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '');

/**
 * Hashtags as typed (spaces, commas, with or without #) → "#a #b", each kept once, in order.
 * \p{M} too: Thai vowel and tone marks are combining marks, not letters, and a Thai word is a hashtag.
 */
export function normHashtags(v: unknown): string | null {
  const words = str(v, 4000).split(/[\s,]+/).map((w) => w.replace(/^#+/, '').trim()).filter(Boolean)
    .filter((w) => /^[\p{L}\p{M}\p{N}_]+$/u.test(w));
  const seen = new Set<string>();
  const out = words.filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  return out.length ? out.map((w) => `#${w}`).join(' ') : null;
}

export const countHashtags = (s: string) => (s.match(/(^|\s)#[\p{L}\p{M}\p{N}_]+/gu) ?? []).length;

/** The text and hashtags one account shows: its own variant, else its platform's, else the master. */
export function resolveFor(post: PostContent, variants: Variant[], platform: PostPlatform, accountId?: string | null) {
  const own = accountId ? variants.find((v) => v.platform === platform && v.accountId === accountId) : undefined;
  const plat = variants.find((v) => v.platform === platform && v.accountId === '');
  const body = (own?.body?.trim() ? own.body : plat?.body?.trim() ? plat.body : post.body) ?? '';
  const hashtags = own?.hashtags ?? plat?.hashtags ?? post.hashtags ?? null;
  const caption = [body.trim(), hashtags ?? ''].filter(Boolean).join('\n\n');
  return { body: body.trim(), hashtags, caption, source: own?.body?.trim() ? 'account' : plat?.body?.trim() ? 'platform' : 'master' } as const;
}

/** Everything that stops this post from going for approval, in words. Empty = it can go. */
export function postProblems(post: PostContent, variants: Variant[]): string[] {
  const p: string[] = [];
  if (!post.platforms.length) p.push('Choose Facebook, Instagram or both');
  const media = post.media ?? [];
  for (const platform of post.platforms) {
    const L = LIMITS[platform];
    const name = platform === 'facebook' ? 'Facebook' : 'Instagram';
    const check = (label: string, accountId: string | null) => {
      const r = resolveFor(post, variants, platform, accountId);
      if (!r.body && !media.length) p.push(`${label}: write the text or add a photo or video`);
      if (r.caption.length > L.text) p.push(`${label}: the text is ${r.caption.length.toLocaleString('en-US')} characters; ${name} allows ${L.text.toLocaleString('en-US')}`);
      if (countHashtags(r.caption) > L.hashtags) p.push(`${label}: at most ${L.hashtags} hashtags`);
    };
    check(name, null);
    for (const v of variants.filter((x) => x.platform === platform && x.accountId)) check(`${name} (one account)`, v.accountId);
    if (L.needsMedia && !media.length) p.push(`${name}: a post needs at least one photo or video`);
    if (media.length > L.maxMedia) p.push(`${name}: at most ${L.maxMedia} photos or videos`);
  }
  return [...new Set(p)];
}

/** What the composer sent → our shape. Unknown keys are dropped; media must be ours (/social/media/<id>). */
export function cleanPostInput(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const platforms = Array.isArray(r.platforms) ? [...new Set(r.platforms.map(String).filter((x): x is PostPlatform => (POST_PLATFORMS as readonly string[]).includes(x)))] : undefined;
  const media = Array.isArray(r.media)
    ? r.media.slice(0, 10).flatMap((m: any) => (m && typeof m.id === 'string' && /^\/social\/media\/[A-Za-z0-9_-]+$/.test(String(m.url)) && (m.kind === 'image' || m.kind === 'video')
      ? [{ id: m.id, url: String(m.url), mime: String(m.mime ?? ''), kind: m.kind, name: typeof m.name === 'string' ? m.name.slice(0, 200) : null }]
      : []))
    : undefined;
  const variants = Array.isArray(r.variants)
    ? r.variants.slice(0, 200).flatMap((v: any) => ((POST_PLATFORMS as readonly string[]).includes(v?.platform)
      ? [{ platform: v.platform as PostPlatform, accountId: typeof v.accountId === 'string' ? v.accountId.slice(0, 40) : '', body: str(v.body, 70_000) || null, hashtags: normHashtags(v.hashtags) }]
      : []))
      .filter((v: Variant) => v.body || v.hashtags)
    : undefined;
  return {
    title: r.title === undefined ? undefined : str(r.title, 200).trim() || null,
    body: r.body === undefined ? undefined : str(r.body, 70_000),
    hashtags: r.hashtags === undefined ? undefined : normHashtags(r.hashtags),
    platforms, media, variants,
    campaignId: r.campaignId === undefined ? undefined : (typeof r.campaignId === 'string' && r.campaignId ? r.campaignId.slice(0, 40) : null),
    project: r.project === undefined ? undefined : str(r.project, 120).trim() || null,
  };
}

/** A campaign's dates: YYYY-MM-DD, the end not before the start. */
export function campaignDatesProblem(starts: unknown, ends: unknown): string | null {
  const d = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  if (starts && !d(starts)) return 'The start is not a date';
  if (ends && !d(ends)) return 'The end is not a date';
  if (d(starts) && d(ends) && String(ends) < String(starts)) return 'The campaign ends before it starts';
  return null;
}

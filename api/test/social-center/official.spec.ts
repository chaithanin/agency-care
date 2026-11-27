import { SocialOfficialService } from '../../src/social-center/social-official.service';
import { containerState, officialPlan, quotaLeft, signMedia, verifyMedia } from '../../src/social-center/social-official.rules';

/**
 * Social Center phase 5 (2026-11-27): official publishing to Facebook Pages and Instagram professional
 * accounts, checked against Meta's docs that day. "Published" only on Meta's answer.
 */
const jpg = (id: string) => ({ id, url: `/social/media/${id}`, mime: 'image/jpeg', kind: 'image' as const });
const png = (id: string) => ({ id, url: `/social/media/${id}`, mime: 'image/png', kind: 'image' as const });
const mp4 = (id: string) => ({ id, url: `/social/media/${id}`, mime: 'video/mp4', kind: 'video' as const });

describe('what Meta will take', () => {
  it('Facebook: text, one photo or several; no video yet', () => {
    expect(officialPlan('facebook', [])).toEqual({ plan: { kind: 'fb_text' } });
    expect(officialPlan('facebook', [png('a')])).toEqual({ plan: { kind: 'fb_photo' } });
    expect(officialPlan('facebook', [jpg('a'), png('b')])).toEqual({ plan: { kind: 'fb_photos' } });
    expect(officialPlan('facebook', [mp4('v')])).toMatchObject({ problem: expect.stringMatching(/Video to a Facebook Page/) });
  });
  it('Instagram: JPEG only, photos or one reel, never both', () => {
    expect(officialPlan('instagram', [jpg('a')])).toEqual({ plan: { kind: 'ig_image' } });
    expect(officialPlan('instagram', [jpg('a'), jpg('b')])).toEqual({ plan: { kind: 'ig_carousel' } });
    expect(officialPlan('instagram', [mp4('v')])).toEqual({ plan: { kind: 'ig_reel' } });
    expect(officialPlan('instagram', [png('a')])).toMatchObject({ problem: expect.stringMatching(/only JPEG/) });
    expect(officialPlan('instagram', [mp4('v'), jpg('a')])).toMatchObject({ problem: expect.stringMatching(/not both/) });
    expect(officialPlan('instagram', [])).toMatchObject({ problem: expect.stringMatching(/needs a photo/) });
  });
  it('reads Meta\'s container status and daily quota', () => {
    expect(containerState('FINISHED')).toBe('ready');
    expect(containerState('IN_PROGRESS')).toBe('wait');
    expect(containerState('EXPIRED')).toBe('failed');
    expect(quotaLeft({ data: [{ quota_usage: 99, config: { quota_total: 100 } }] })).toBe(true);
    expect(quotaLeft({ data: [{ quota_usage: 50, config: { quota_total: 50 } }] })).toBe(false);
    expect(quotaLeft(null)).toBe(true);
  });
});

describe('the public media link', () => {
  const now = Date.parse('2026-11-27T05:00:00Z');
  it('works for one hour, for one file, and cannot be forged or stretched', () => {
    const exp = now + 3_600_000;
    const sig = signMedia('f1', exp, 'k');
    expect(verifyMedia('f1', exp, sig, 'k', now)).toBeNull();
    expect(verifyMedia('f2', exp, sig, 'k', now)).toMatch(/not valid/);
    expect(verifyMedia('f1', exp, sig, 'other', now)).toMatch(/not valid/);
    expect(verifyMedia('f1', exp, sig, 'k', exp + 1)).toMatch(/expired/);
    expect(verifyMedia('f1', now + 10 * 3_600_000, signMedia('f1', now + 10 * 3_600_000, 'k'), 'k', now)).toMatch(/not valid/);
    expect(verifyMedia('f1', exp, 'zz', 'k', now)).toMatch(/not valid/);
  });
});

function setup(task: Record<string, unknown>, metaAnswers: Record<string, any> = {}) {
  process.env.INTEGRATION_TOKEN_KEY = 'k';
  process.env.APP_URL = 'https://agency.example';
  const t: any = { id: 't1', mode: 'official', status: 'queued', attempts: 0, accountId: 'a1', batch: { createdById: 'm1' }, caption: 'Villas\n\n#pattaya', createdAt: new Date(), startedAt: null, ...task };
  const writes: any[] = [];
  const updates: any[] = [];
  const events: any[] = [];
  const prisma: any = {
    socialPublishingTask: {
      findMany: async () => [t],
      updateMany: async ({ data }: any) => { updates.push(data); Object.assign(t, data); return { count: 1 }; },
      update: async ({ data }: any) => { updates.push(data); Object.assign(t, data); },
    },
    socialTaskEvent: { create: async ({ data }: any) => events.push(data) },
    socialAccount: { update: async () => undefined },
    metaAsset: { findUnique: async () => ({ parentId: 'PAGE9' }) },
  };
  const conn: any = {
    systemToken: async () => 'SYS',
    read: jest.fn(async (_tok: string, path: string) => {
      if (path in metaAnswers) return metaAnswers[path];
      if (path.endsWith('/content_publishing_limit')) return { ok: true, body: { data: [{ quota_usage: 1, config: { quota_total: 100 } }] } };
      if (/^\/PAGE\d?$|^\/PAGE9$/.test(path)) return { ok: true, body: { access_token: 'PAGETOKEN' } };
      return { ok: true, body: { permalink_url: 'https://facebook.com/p/1', permalink: 'https://instagram.com/p/1' } };
    }),
  };
  let n = 0;
  const pub: any = { write: jest.fn(async (token: string, key: string, step: string, path: string, params: any) => { writes.push({ token, key, step, path, params }); if (step === 'social_post' && path.endsWith('/photos')) return 'PAGE_POSTID'; return `ID${++n}`; }) };
  const svc = new SocialOfficialService(prisma, { log: jest.fn() } as any, {} as any, conn, pub);
  return { svc, t, writes, updates, events, conn };
}

describe('publishing through Meta', () => {
  afterEach(() => { delete process.env.META_WRITES_DISABLED; });
  const now = Date.parse('2026-11-27T05:00:00Z');

  it('a Facebook Page photo: the Page token, a signed one-hour link, the caption; published on Meta\'s id', async () => {
    const { svc, t, writes, events } = setup({ platform: 'facebook', account: { accountRef: 'PAGE1' }, media: [jpg('f1')] });
    expect(await svc.publishDue(now)).toEqual({ due: 1, published: 1 });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ token: 'PAGETOKEN', key: 'social-task:t1:post', path: '/PAGE1/photos', params: { caption: 'Villas\n\n#pattaya' } });
    expect(writes[0].params.url).toMatch(/^https:\/\/agency\.example\/api\/social-center\/public-media\/f1\?exp=\d+&sig=[0-9a-f]{64}$/);
    expect(t).toMatchObject({ status: 'published', externalId: 'PAGE_POSTID', externalUrl: 'https://facebook.com/p/1' });
    expect(events[0]).toMatchObject({ fromStatus: 'queued', toStatus: 'published', byId: 'system:meta' });
  });

  it('several Facebook photos are uploaded unpublished, then posted together', async () => {
    const { svc, writes } = setup({ platform: 'facebook', account: { accountRef: 'PAGE1' }, media: [jpg('a'), jpg('b')] });
    await svc.publishDue(now);
    expect(writes.map((w) => [w.path, w.params.published])).toEqual([['/PAGE1/photos', 'false'], ['/PAGE1/photos', 'false'], ['/PAGE1/feed', undefined]]);
    expect(JSON.parse(writes[2].params['attached_media[1]'])).toEqual({ media_fbid: 'ID2' });
  });

  it('an Instagram carousel: children, the carousel, the quota, then publish', async () => {
    const { svc, writes, t } = setup({ platform: 'instagram', account: { accountRef: 'IG1' }, media: [jpg('a'), jpg('b')] });
    await svc.publishDue(now);
    expect(writes.map((w) => [w.key.split(':').slice(2).join(':'), w.path])).toEqual([
      ['child:0', '/IG1/media'], ['child:1', '/IG1/media'], ['container', '/IG1/media'], ['publish', '/IG1/media_publish'],
    ]);
    expect(writes[2].params).toMatchObject({ media_type: 'CAROUSEL', children: 'ID1,ID2', caption: 'Villas\n\n#pattaya' });
    expect(writes[3].params).toEqual({ creation_id: 'ID3' });
    expect(t.status).toBe('published');
  });

  it('a reel still processing waits a minute without counting as a failure', async () => {
    const { svc, t, writes } = setup({ platform: 'instagram', account: { accountRef: 'IG1' }, media: [mp4('v')] }, { '/ID1': { ok: true, body: { status_code: 'IN_PROGRESS' } } });
    await svc.publishDue(now);
    expect(t).toMatchObject({ status: 'queued', attempts: 0 });
    expect(t.nextAttemptAt.getTime()).toBe(now + 60_000);
    expect(writes.some((w) => w.path.endsWith('/media_publish'))).toBe(false);
  });

  it('a full Instagram quota is retried later; a Meta refusal three times becomes Failed', async () => {
    const s = setup({ platform: 'instagram', account: { accountRef: 'IG1' }, media: [jpg('a')] }, { '/IG1/content_publishing_limit': { ok: true, body: { data: [{ quota_usage: 100, config: { quota_total: 100 } }] } } });
    await s.svc.publishDue(now);
    expect(s.t).toMatchObject({ status: 'queued', attempts: 1 });
    expect(s.t.error).toMatch(/daily limit .* \(attempt 1 of 3\)/);
    s.t.attempts = 2;
    await s.svc.publishDue(now);
    expect(s.t).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('a PNG never reaches Instagram: Failed at once, with the reason', async () => {
    const { svc, t, writes } = setup({ platform: 'instagram', account: { accountRef: 'IG1' }, media: [png('a')] });
    await svc.publishDue(now);
    expect(writes).toHaveLength(0);
    expect(t).toMatchObject({ status: 'failed', error: expect.stringMatching(/only JPEG/) });
  });

  it('the kill switch stops every write', async () => {
    const { svc, writes } = setup({ platform: 'facebook', account: { accountRef: 'PAGE1' }, media: [] });
    process.env.META_WRITES_DISABLED = 'true';
    expect(await svc.publishDue(now)).toEqual({ skipped: 'META_WRITES_DISABLED' });
    expect(writes).toHaveLength(0);
  });
});

describe('connected accounts come from Settings -> Meta', () => {
  it('enabled Pages and Instagram accounts become meta accounts; one the older module holds is left alone', async () => {
    const created: any[] = [];
    const prisma: any = {
      metaAsset: { findMany: async () => [
        { kind: 'page', metaId: 'P1', name: 'Harmonia Pattaya', label: null, enabled: true, visible: true },
        { kind: 'instagram', metaId: 'I1', name: 'harmonia.pattaya', label: null, enabled: true, visible: true },
        { kind: 'page', metaId: 'P2', name: 'Old', label: null, enabled: true, visible: true },
        { kind: 'page', metaId: 'P3', name: 'Off', label: null, enabled: false, visible: true },
      ] },
      socialAccount: {
        findUnique: async ({ where }: any) => (where.platform_accountRef.accountRef === 'P2' ? { id: 'x', connectionType: 'oauth' } : null),
        create: async ({ data }: any) => created.push(data), update: jest.fn(),
      },
    };
    const svc = new SocialOfficialService(prisma, { log: jest.fn() } as any, {} as any, {} as any, {} as any);
    const r = await svc.sync({ id: 'm', role: 'manager', activeRole: 'manager' } as any);
    expect(r).toMatchObject({ added: 2, updated: 0, skipped: [expect.stringMatching(/^Old/)] });
    expect(created.map((c) => [c.platform, c.accountRef, c.connectionType, c.accountType])).toEqual([
      ['facebook', 'P1', 'meta', 'facebook_page'], ['instagram', 'I1', 'meta', 'instagram_professional'],
    ]);
    await expect(svc.sync({ id: 'k', role: 'marketing', activeRole: 'marketing' } as any)).rejects.toThrow(/manager/);
  });
});

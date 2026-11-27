import { readFileSync } from 'fs';
import { join } from 'path';
import { SocialPostsService } from '../../src/social-center/social-posts.service';
import { campaignDatesProblem, cleanPostInput, normHashtags, postProblems, resolveFor } from '../../src/social-center/social-post.rules';

/** Social Center phase 2 (2026-11-27): master post, variants, approval, templates, campaigns. */
const img = { id: 'm1', url: '/social/media/m1', mime: 'image/jpeg', kind: 'image' as const };

describe('what each account shows', () => {
  const post = { body: 'Pool villas from 5.9M', hashtags: '#pattaya', platforms: ['facebook', 'instagram'] as any, media: [img] };
  const variants = [
    { platform: 'instagram' as const, accountId: '', body: 'IG text', hashtags: '#ig' },
    { platform: 'instagram' as const, accountId: 'a7', body: 'Only for Nok', hashtags: null },
  ];
  it('the most specific text wins: the account, then the platform, then the master', () => {
    expect(resolveFor(post, variants, 'facebook')).toMatchObject({ body: 'Pool villas from 5.9M', hashtags: '#pattaya', source: 'master' });
    expect(resolveFor(post, variants, 'instagram')).toMatchObject({ body: 'IG text', hashtags: '#ig', source: 'platform' });
    expect(resolveFor(post, variants, 'instagram', 'a7')).toMatchObject({ body: 'Only for Nok', hashtags: '#ig', source: 'account' });
    expect(resolveFor(post, variants, 'instagram', 'a7').caption).toBe('Only for Nok\n\n#ig');
  });

  it('hashtags typed any way become one clean list, each once', () => {
    expect(normHashtags('pattaya, #Pattaya  ##villa #พัทยา bad-tag')).toBe('#pattaya #villa #พัทยา');
    expect(normHashtags('')).toBeNull();
  });
});

describe('checked for every platform before approval', () => {
  it('Instagram needs a photo or video; captions are counted after the hashtags are added', () => {
    expect(postProblems({ body: 'x', hashtags: null, platforms: ['instagram'], media: [] }, [])).toContain('Instagram: a post needs at least one photo or video');
    expect(postProblems({ body: 'x', hashtags: null, platforms: ['facebook'], media: [] }, [])).toEqual([]);
    const long = 'a'.repeat(2195);
    expect(postProblems({ body: long, hashtags: '#abcdef', platforms: ['instagram'], media: [img] }, [])).toEqual([expect.stringMatching(/Instagram: the text is 2,204 characters; Instagram allows 2,200/)]);
    expect(postProblems({ body: '', hashtags: null, platforms: [], media: [] }, [])).toContain('Choose Facebook, Instagram or both');
    const many = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ');
    expect(postProblems({ body: 'x', hashtags: many, platforms: ['facebook'], media: [] }, [])).toEqual(['Facebook: at most 30 hashtags']);
  });

  it('an account variant is checked too', () => {
    const p = postProblems({ body: 'ok', hashtags: null, platforms: ['instagram'], media: [img] }, [{ platform: 'instagram', accountId: 'a1', body: 'b'.repeat(2300), hashtags: null }]);
    expect(p).toEqual([expect.stringMatching(/^Instagram \(one account\): the text is 2,300/)]);
  });

  it('only media uploaded here is accepted; unknown keys are dropped', () => {
    const c = cleanPostInput({ media: [img, { id: 'x', url: 'https://evil.example/a.jpg', kind: 'image' }], platforms: ['facebook', 'tiktok'], evil: 1 });
    expect(c.media).toEqual([{ ...img, name: null }]);
    expect(c.platforms).toEqual(['facebook']);
    expect((c as any).evil).toBeUndefined();
    expect(campaignDatesProblem('2026-12-10', '2026-12-01')).toMatch(/ends before/);
  });
});

function setup() {
  const posts: any[] = [];
  const variants: any[] = [];
  const approvals: any[] = [];
  const notes: any[] = [];
  const users = [['k1', 'marketing'], ['m1', 'manager'], ['s1', 'super_admin'], ['s2', 'super_admin']].map(([id, role]) => ({ id, role, activeRole: role, isActive: true }));
  const match = (r: any, w: any) => Object.entries(w).every(([k, v]) => r[k] === v);
  const prisma: any = {
    socialPost: {
      create: async ({ data }: any) => { const r = { id: `p${posts.length + 1}`, variants: [], ...data }; posts.push(r); return { id: r.id }; },
      findUnique: async ({ where }: any) => { const p = posts.find((x) => x.id === where.id); return p ? { ...p, variants: variants.filter((v) => v.postId === p.id) } : null; },
      updateMany: async ({ where, data }: any) => { const p = posts.find((x) => match(x, where)); if (!p) return { count: 0 }; Object.assign(p, data); return { count: 1 }; },
      update: async ({ where, data }: any) => Object.assign(posts.find((x) => x.id === where.id), data),
    },
    socialPostVariant: {
      deleteMany: async ({ where }: any) => { for (let i = variants.length - 1; i >= 0; i -= 1) if (variants[i].postId === where.postId) variants.splice(i, 1); },
      createMany: async ({ data }: any) => { variants.push(...data); },
    },
    socialMediaFile: { findMany: async () => [{ id: 'm1', mime: 'image/jpeg', kind: 'image' }] },
    socialCampaign: { findUnique: async () => ({ id: 'c1' }) },
    marketingApproval: {
      findMany: async ({ where }: any) => approvals.filter((a) => a.subjectId === where.subjectId),
      create: async ({ data }: any) => { if (approvals.some((a) => a.subjectId === data.subjectId && a.version === data.version && a.step === data.step)) throw Object.assign(new Error('u'), { code: 'P2002' }); approvals.push(data); },
    },
    user: { findMany: async () => users },
    $transaction: async (fn: any) => fn(prisma),
  };
  const notif: any = { createInAppFor: jest.fn(async (key: string, id: string) => notes.push({ key, id })) };
  const svc = new SocialPostsService(prisma, { log: jest.fn() } as any, notif, {} as any);
  return { svc, posts, variants, approvals, notes };
}
const u = (id: string, role: string) => ({ id, role, activeRole: role, name: id }) as any;

describe('a post through the chain', () => {
  it('written by marketing, step 1 a manager, step 2 a super admin; an edit after starts again', async () => {
    const { svc, posts, notes } = setup();
    const { id } = await svc.create(u('k1', 'marketing'), { title: 'Dec', body: 'Pool villas', platforms: ['facebook', 'instagram'], media: [img], variants: [{ platform: 'instagram', body: 'IG' }] });
    expect(posts[0]).toMatchObject({ mode: 'guided', status: 'draft', approvalState: 'draft' });
    await svc.submit(u('k1', 'marketing'), id);
    expect(notes.filter((n) => n.key === 'marketing_approval_needed').map((n) => n.id).sort()).toEqual(['m1', 's1', 's2']);
    await expect(svc.decide(u('k1', 'manager'), id, { decision: 'approved' })).rejects.toThrow(/You created this/);
    await svc.decide(u('m1', 'manager'), id, { decision: 'approved' });
    await expect(svc.decide(u('m1', 'manager'), id, { decision: 'approved' })).rejects.toThrow(/super admin/);
    await svc.decide(u('s1', 'super_admin'), id, { decision: 'approved' });
    expect(posts[0].approvalState).toBe('approved');
    await svc.update(u('k1', 'marketing'), id, { body: 'Changed' });
    expect(posts[0]).toMatchObject({ approvalState: 'draft', version: 2 });
  });

  it('an Instagram post without a photo cannot be sent', async () => {
    const { svc } = setup();
    const { id } = await svc.create(u('k1', 'marketing'), { body: 'x', platforms: ['instagram'] });
    await expect(svc.submit(u('k1', 'marketing'), id)).rejects.toThrow(/needs at least one photo/);
  });

  it('a duplicate is a fresh draft with the same text and variants', async () => {
    const { svc, posts, variants } = setup();
    const { id } = await svc.create(u('k1', 'marketing'), { title: 'Dec', body: 'x', platforms: ['facebook'], variants: [{ platform: 'facebook', body: 'FB' }] });
    posts[0].approvalState = 'approved';
    const copy = await svc.duplicate(u('m1', 'manager'), id);
    expect(posts.find((p) => p.id === copy.id)).toMatchObject({ approvalState: 'draft', version: 1, title: 'Dec (copy)', createdById: 'm1' });
    expect(variants.filter((v) => v.postId === copy.id)).toEqual([{ postId: copy.id, platform: 'facebook', accountId: '', body: 'FB', hashtags: null }]);
  });
});

describe('the older module never publishes a Social Center post', () => {
  it('every write route there refuses a guided post, and its list leaves them out', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'social', 'social-post.service.ts'), 'utf8');
    expect((src.match(/await this\.assertApiPost\(id\);/g) ?? []).length).toBe(6);
    expect(src).toContain("const where: any = { mode: 'api' };");
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';
import { COPY_BATCH, attachFilesToMany } from '../../../web/src/api/planSpread';
import { COPYABLE, MAX_COPY_TARGETS } from '../../src/attachments/attachments.service';
import { AUDIENCE_CAP } from '../../src/agency-promotion/audience.rules';

// Owner, 2026-12-15: "cannot attach file" on Create Promotion - the form said "Save as a draft
// first", and a promotion issued to several agencies never reached a page with Files at all.
describe('files on a new promotion', () => {
  const file = (name: string) => ({ name }) as unknown as File;
  function fakePost(copyFailsFor: string[] = []) {
    const calls: { url: string; body: unknown }[] = [];
    let n = 0;
    const post = async (url: string, body: unknown) => {
      calls.push({ url, body });
      if (url.startsWith('/attachments/agency_promotion/')) return { data: { id: `att${++n}` } };
      const ids = (body as { entityIds: string[] }).entityIds;
      const failed = ids.filter((i) => copyFailsFor.includes(i)).map((entityId) => ({ entityId, reason: 'Not allowed' }));
      return { data: { copied: ids.length - failed.length, failed } };
    };
    return { post: post as never, calls };
  }

  it('promotion files may be copied, in parts the server accepts, enough for the largest audience', () => {
    expect(COPYABLE).toContain('agency_promotion');
    expect(COPY_BATCH).toBe(MAX_COPY_TARGETS);
    expect(AUDIENCE_CAP).toBeGreaterThan(COPY_BATCH); // why the copy goes in parts
  });

  it('a file goes up ONCE and is copied to the other promotions, 300 at a time', async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `ap${i}`);
    const { post, calls } = fakePost();
    const res = await attachFilesToMany(post, 'agency_promotion', ids, [file('artwork.pdf')], 'promotions');
    expect(res).toEqual({ sent: 1, failed: [] });
    expect(calls.map((c) => c.url)).toEqual([
      '/attachments/agency_promotion/ap0', '/attachments/file/att1/copy', '/attachments/file/att1/copy',
    ]);
    expect((calls[1].body as { entityIds: string[] }).entityIds).toHaveLength(300);
    expect((calls[2].body as { entityIds: string[] }).entityIds).toHaveLength(149);
  });

  it('a promotion the copy missed is named, not hidden', async () => {
    const { post } = fakePost(['ap2']);
    const res = await attachFilesToMany(post, 'agency_promotion', ['ap0', 'ap1', 'ap2'], [file('a.pdf')], 'promotions');
    expect(res.sent).toBe(0);
    expect(res.failed[0]).toMatch(/a\.pdf \(missing from 1 of 3 promotions: Not allowed\)/);
  });

  it('the form takes files before saving and sends them after', () => {
    const src = readFileSync(join(__dirname, '../../../web/src/pages/AgencyPromotionFormPage.tsx'), 'utf8');
    expect(src).not.toMatch(/Save as a draft first/);
    expect(src).toMatch(/<PendingAttachments files=\{pendingFiles\}/);
    expect(src).toMatch(/uploadPending\('agency_promotion', data\.id, pendingFiles\)/);
    expect(src).toMatch(/attachFilesToMany\(\(url, b\) => api\.post\(url, b\), 'agency_promotion', ids, pendingFiles/);
  });
});

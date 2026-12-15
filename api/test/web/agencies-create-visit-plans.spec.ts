import { readFileSync } from 'fs';
import { join } from 'path';
import { PLAN_ACTIVITY_OPTIONS, activityDefaults, attachFilesToPlans, layoutToRows, rowsToItems } from '../../../web/src/api/planSpread';

/**
 * Agencies -> select agencies -> "Create Visit Plans (N Agencies)" (owner, 2026-12-12):
 * "how many agency visit per day", "comments to guide the seller", "visit agency office, or call
 * agency , or text agency", "attached files", "add another seller or user ... so both of them get
 * this plan".
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the type of activity', () => {
  it('offers the three the owner named', () => {
    expect(PLAN_ACTIVITY_OPTIONS.map((o) => o.label)).toEqual(['Visit agency office', 'Call agency', 'Text agency']);
  });

  it('a call and a text are the Call / Text category with the choice already made', () => {
    expect(activityDefaults('visit')).toEqual({ category: 'routine_visit', callOrText: '' });
    expect(activityDefaults('call')).toEqual({ category: 'call_appointment', callOrText: 'call' });
    expect(activityDefaults('text')).toEqual({ category: 'call_appointment', callOrText: 'text' });
  });

  it('reaches the rows that are created, so nobody is asked "call or text?" again', () => {
    const rows = layoutToRows({ days: [{ day: '2026-12-15', agencyIds: ['a1'] }], skipped: [], total: 1 }, activityDefaults('text'));
    expect(rowsToItems(rows)).toEqual([{ agencyId: 'a1', planDate: '2026-12-15', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' }]);
  });
});

describe('files on every plan', () => {
  const file = (name: string) => ({ name, size: 10, type: 'application/pdf' }) as unknown as File;

  /** `uploadFailsAt`: the upload (1, 2, ...) the server refuses. */
  function fakePost(opts: { uploadFailsAt?: number; copyFailed?: { entityId: string; reason: string }[] } = {}) {
    const calls: { url: string; body: unknown }[] = [];
    let uploads = 0;
    let n = 0;
    const post = async (url: string, body: unknown) => {
      calls.push({ url, body });
      if (url.startsWith('/attachments/visit_plan/')) {
        if (++uploads === opts.uploadFailsAt) {
          throw Object.assign(new Error('x'), { response: { data: { message: 'Files can be 20 MB at most' } } });
        }
        return { data: { id: `att${++n}` } };
      }
      return { data: { copied: 2, failed: opts.copyFailed ?? [] } };
    };
    return { post: post as never, calls };
  }

  it('each file is uploaded ONCE, to the first plan, and copied to the rest', async () => {
    const { post, calls } = fakePost();
    const res = await attachFilesToPlans(post, ['p1', 'p2', 'p3'], [file('brochure.pdf'), file('map.pdf')]);
    expect(res).toEqual({ sent: 2, failed: [] });
    expect(calls.map((c) => c.url)).toEqual([
      '/attachments/visit_plan/p1', '/attachments/file/att1/copy',
      '/attachments/visit_plan/p1', '/attachments/file/att2/copy',
    ]);
    expect(calls[1].body).toEqual({ entityIds: ['p2', 'p3'] });
  });

  it('one plan: no copy is asked for', async () => {
    const { post, calls } = fakePost();
    await attachFilesToPlans(post, ['p1'], [file('a.pdf')]);
    expect(calls.map((c) => c.url)).toEqual(['/attachments/visit_plan/p1']);
  });

  it('a file that fails is named with the reason, and the next one is still sent', async () => {
    const { post, calls } = fakePost({ uploadFailsAt: 1 });
    const res = await attachFilesToPlans(post, ['p1', 'p2'], [file('big.mov'), file('a.pdf')]);
    expect(res.sent).toBe(1);
    expect(res.failed).toEqual(['big.mov (Files can be 20 MB at most)']);
    // the refused file is not copied anywhere; the next is uploaded and copied
    expect(calls.map((c) => c.url)).toEqual(['/attachments/visit_plan/p1', '/attachments/visit_plan/p1', '/attachments/file/att1/copy']);
  });

  it('a file missing from some plans is named, not counted as attached', async () => {
    const { post } = fakePost({ copyFailed: [{ entityId: 'p3', reason: 'This is not your plan' }] });
    const res = await attachFilesToPlans(post, ['p1', 'p2', 'p3'], [file('a.pdf')]);
    expect(res.sent).toBe(0);
    expect(res.failed[0]).toMatch(/a\.pdf \(missing from 1 of 3 plans: This is not your plan\)/);
  });

  it('no plans or no files: nothing is sent', async () => {
    const { post, calls } = fakePost();
    expect(await attachFilesToPlans(post, [], [file('a.pdf')])).toEqual({ sent: 0, failed: [] });
    expect(await attachFilesToPlans(post, ['p1'], [])).toEqual({ sent: 0, failed: [] });
    expect(calls).toHaveLength(0);
  });
});

describe('the dialog', () => {
  // Owner, 15 Dec (#8): the dialog moved out of All Agencies into components/agency/BulkPlansDialog,
  // so that every agency list opens the same one. These assertions follow it there, deliberately;
  // All Agencies opens it through AgencyBulkActions like the other lists.
  const PAGE = WEB('components', 'agency', 'BulkPlansDialog.tsx');

  it('All Agencies opens the shared dialog, and keeps no copy of its own', () => {
    const agencies = WEB('pages', 'AgenciesPage.tsx');
    expect(agencies).toContain('<AgencyBulkActions selected={selectedAgencies}');
    expect(agencies).not.toContain("'/visits/plans/bulk'");
    expect(agencies).not.toContain('<PlanSpreadReview');
  });

  it('lays the agencies over the days on the server, reviews, then creates in one request', () => {
    expect(PAGE).toContain("'/visits/plans/bulk/preview'");
    expect(PAGE).toContain("'/visits/plans/bulk'");
    expect(PAGE).toContain('<PlanSpreadReview');
    // the old loop - one request per agency, failures swallowed - is gone
    expect(PAGE).not.toContain("await api.post('/visits/plans', { agencyId: a.id");
  });

  it('asks for how many a day, the activity, guidance, files and the people going along', () => {
    expect(PAGE).toContain('label="Agencies per day"');
    expect(PAGE).toContain('PLAN_ACTIVITY_OPTIONS.map(');
    expect(PAGE).toContain('label="Guidance for the seller"');
    expect(PAGE).toContain('<PendingAttachments files={bulkFiles}');
    expect(PAGE).toContain('label="Also give these plans to"');
    expect(PAGE).toContain('requestDetails: bulkGuidance.trim()');
    expect(PAGE).toContain('attendeeIds: bulkAlong');
    expect(PAGE).toContain('attachFilesToPlans(');
  });

  it('the seller is never also one of the people going along', () => {
    expect(PAGE).toContain('employees.filter((e) => e.id !== bulkSeller)');
  });

  it('the seller reads the guidance on the visit itself', () => {
    const DETAIL = WEB('pages', 'VisitDetailPage.tsx');
    expect(DETAIL).toContain('Guidance for this visit');
    expect(DETAIL).toContain('{plan.requestDetails}');
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';
import { COPY_BATCH, attachFilesToMany, copyTemplateFiles } from '../../../web/src/api/planSpread';
import { AUDIENCE_NOTE, AUDIENCE_OPTIONS, audienceBody, isGroupAudience } from '../../../web/src/utils/promotionAudience';
import { AGENCY_TYPE_FILTERS, TYPE_NONE, matchesAgencyType } from '../../../web/src/utils/agencyTypeFilter';
import {
  CONDITION_MARK, termsCondition as webCondition, termsInRange, validityError, validityLabel,
} from '../../../web/src/utils/termsValidity';
import { AUDIENCE_KINDS } from '../../src/agency-promotion/audience.rules';
import { termsCondition as serverCondition, termsDay, termsValidityError } from '../../src/agency-promotion/terms.rules';

/**
 * The screens for the owner's feedback of 15 Dec 2026: #16 (a promotion template's files, and the
 * audience: all / online / freelance / a selected list) and #17 (Standard Terms with files, who
 * received them, valid dates, a from–to search and a condition mark).
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the audience on Create Promotion', () => {
  it('offers the owner\'s four choices besides one agency, each a word the server knows', () => {
    expect(AUDIENCE_OPTIONS.map((o) => o.value)).toEqual(['one', 'selected', 'online', 'freelance', 'all']);
    for (const o of AUDIENCE_OPTIONS) if (o.value !== 'one') expect(AUDIENCE_KINDS).toContain(o.value);
  });

  it('a group is sent as the word alone - never a list the page built from its 50 agencies', () => {
    const picked = [{ id: 'a1' }, { id: 'a2' }];
    expect(audienceBody('online', picked)).toEqual({ audience: 'online' });
    expect(audienceBody('freelance', picked)).toEqual({ audience: 'freelance' });
    expect(audienceBody('all', picked)).toEqual({ audience: 'all' });
    expect(audienceBody('selected', picked)).toEqual({ audience: 'selected', agencyIds: ['a1', 'a2'] });
    expect(isGroupAudience('online')).toBe(true);
    expect(isGroupAudience('selected')).toBe(false);
    expect(isGroupAudience('one')).toBe(false);
  });

  it('each group says what it counts', () => {
    expect(AUDIENCE_NOTE.online).toMatch(/marked Online/);
    expect(AUDIENCE_NOTE.freelance).toMatch(/type is Freelance/);
    expect(AUDIENCE_NOTE.all).toMatch(/not just the ones listed on this page/);
  });

  it('the form sends the same body to the preview and to the create', () => {
    const form = WEB('pages', 'AgencyPromotionFormPage.tsx');
    expect(form).toContain("api.post('/agency-promotions/audience/preview', audienceBody(audience, bulkPicked))");
    expect(form).toContain('...audienceBody(audience, bulkPicked),');
    expect(form).toContain('{AUDIENCE_OPTIONS.map((o) => <ToggleButton key={o.value} value={o.value}>{o.label}</ToggleButton>)}');
    // the old hand-built body is gone
    expect(form).not.toContain("audience: audience === 'all' ? 'all' : 'selected'");
  });
});

describe('a promotion template\'s files', () => {
  const form = WEB('pages', 'AgencyPromotionFormPage.tsx');
  const templates = WEB('pages', 'AgencyPromotionTemplatesPage.tsx');

  it('a new template takes files before it is saved', () => {
    expect(templates).toContain('<PendingAttachments files={pendingFiles} onChange={setPendingFiles} label="Photos and files" />');
    expect(templates).toContain("uploadPending('promotion_template', data.id, pendingFiles)");
  });

  it('"Create promotion from this template" really fills the form from it', () => {
    expect(templates).toContain('navigate(`/agency-care/promotions/create?templateId=${encodeURIComponent(t.id)}`)');
    expect(form).toContain("const tid = qs.get('templateId');");
    expect(form).toContain('if (isEdit || !tid || templateApplied.current || !projectsLoaded) return;');
  });

  it('the files are shown read-only and copied after save, for the people who may read them', () => {
    expect(form).toContain('const seesTemplateFiles = isApprover(effectiveRole(user));');
    expect(form).toContain('<Attachments entity="promotion_template" id={fromTemplate.id} readOnly dense');
    expect(form).toContain('if (!fromTemplate || !withTemplateFiles || !seesTemplateFiles || !ids.length) return;');
    expect(form).toContain('await copyTemplateFiles((url, b) => api.post(url, b), files, ids);');
    expect(form).toContain('await sendTemplateFiles(ids);');
    expect(form).toContain('if (!isEdit && data?.id) await sendTemplateFiles([data.id]);');
  });

  function fakePost(failFor: string[] = [], throwOn = -1) {
    const calls: { url: string; body: any }[] = [];
    const post = async (url: string, body: any) => {
      calls.push({ url, body });
      if (calls.length === throwOn) throw Object.assign(new Error('x'), { response: { data: { message: 'Server down' } } });
      const failed = (body.entityIds as string[]).filter((i) => failFor.includes(i)).map((entityId) => ({ entityId, reason: 'Not allowed' }));
      return { data: { copied: body.entityIds.length - failed.length, failed } };
    };
    return { post: post as never, calls };
  }
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

  it('stored files are copied, never uploaded again, in parts the server accepts', async () => {
    const { post, calls } = fakePost();
    const res = await copyTemplateFiles(post, [{ id: 'f1', name: 'flyer.pdf' }, { id: 'f2', name: 'price.jpg' }], ids(650));
    expect(res).toEqual({ sent: 2, failed: [] });
    expect(calls.map((c) => c.url)).toEqual([
      '/attachments/file/f1/copy', '/attachments/file/f1/copy', '/attachments/file/f1/copy',
      '/attachments/file/f2/copy', '/attachments/file/f2/copy', '/attachments/file/f2/copy',
    ]);
    expect(calls.map((c) => c.body.entityIds.length)).toEqual([COPY_BATCH, COPY_BATCH, 50, COPY_BATCH, COPY_BATCH, 50]);
    for (const c of calls) expect(c.body.entity).toBe('agency_promotion');
  });

  it('a file that missed some promotions is named, and the rest still go', async () => {
    const { post } = fakePost(['p3']);
    const res = await copyTemplateFiles(post, [{ id: 'f1', name: 'flyer.pdf' }, { id: 'f2', name: 'price.jpg' }], ids(5));
    expect(res.sent).toBe(0);
    expect(res.failed).toEqual([
      'flyer.pdf (missing from 1 of 5 promotions: Not allowed)',
      'price.jpg (missing from 1 of 5 promotions: Not allowed)',
    ]);
  });

  it('a part that fails outright is counted against the file, not thrown', async () => {
    const { post } = fakePost([], 1);
    const res = await copyTemplateFiles(post, [{ id: 'f1', name: 'flyer.pdf' }], ids(3));
    expect(res.failed).toEqual(['flyer.pdf (missing from 3 of 3 promotions: Server down)']);
  });

  it('nothing to do is nothing done', async () => {
    const { post, calls } = fakePost();
    expect(await copyTemplateFiles(post, [], ids(3))).toEqual({ sent: 0, failed: [] });
    expect(await copyTemplateFiles(post, [{ id: 'f1', name: 'a' }], [])).toEqual({ sent: 0, failed: [] });
    expect(calls).toEqual([]);
  });

  it('the upload-and-copy for new files still sends no kind - same kind as before', async () => {
    const calls: { url: string; body: any }[] = [];
    const post = async (url: string, body: any) => {
      calls.push({ url, body });
      if (url.startsWith('/attachments/agency_promotion/')) return { data: { id: 'att1' } };
      return { data: { copied: body.entityIds.length, failed: [] } };
    };
    await attachFilesToMany(post as never, 'agency_promotion', ['p1', 'p2'], [{ name: 'a.pdf' } as unknown as File]);
    expect(calls[1]).toEqual({ url: '/attachments/file/att1/copy', body: { entityIds: ['p2'] } });
  });
});

describe('online agencies on the agency screens', () => {
  it('the type filter: online is its own flag beside company / freelance', () => {
    const company = { agencyType: 'company', isOnline: false };
    const onlineCo = { agencyType: 'company', isOnline: true };
    const free = { agencyType: 'freelance' };
    const unset = { agencyType: null, isOnline: true };
    expect(AGENCY_TYPE_FILTERS.map((o) => o.label)).toEqual(['Company', 'Freelance', 'Online', 'Type not set']);
    expect([company, onlineCo, free, unset].filter((a) => matchesAgencyType(a, 'company'))).toEqual([company, onlineCo]);
    expect([company, onlineCo, free, unset].filter((a) => matchesAgencyType(a, 'online'))).toEqual([onlineCo, unset]);
    expect([company, onlineCo, free, unset].filter((a) => matchesAgencyType(a, 'freelance'))).toEqual([free]);
    expect([company, onlineCo, free, unset].filter((a) => matchesAgencyType(a, TYPE_NONE))).toEqual([unset]);
    expect([company, onlineCo, free, unset].filter((a) => matchesAgencyType(a, ''))).toHaveLength(4);
  });

  it('the list filters on it, and clearing the filters clears it', () => {
    const page = WEB('pages', 'AgenciesPage.tsx');
    expect(page).toContain('if (!matchesAgencyType(a, filterType)) return false;');
    expect(page).toMatch(/filterLast, filterType, stats, today\]\);/);
    expect(page).toMatch(/setFilterLast\(''\); setFilterType\(''\);/);
    expect(page).toContain('<TextField select size="small" label="Type" value={filterType}');
  });

  it('the agency form sets it, and leaves it alone when it never had it', () => {
    const dlg = WEB('components', 'AddAgencyDialog.tsx');
    expect(dlg).toContain('isOnline: false,');
    expect(dlg).toContain('isOnline: (editFor as { isOnline?: boolean | null }).isOnline === true,');
    expect(dlg).toContain("...(editFor && (editFor as { isOnline?: boolean }).isOnline === undefined && !form.isOnline ? {} : { isOnline: form.isOnline }),");
    expect(dlg).toContain('label="Online agency (sells online)"');
  });

  it('the agency page says it', () => {
    expect(WEB('pages', 'AgencyDetailPage.tsx')).toContain('<Field label="Online agency" value={yesNo(a.isOnline)} />');
  });
});

describe('Standard Terms: the dates on the screen agree with the server', () => {
  const sets = [
    {}, { validFrom: '2027-01-01' }, { validTo: '2027-06-15' }, { validFrom: '2027-06-16' }, { validTo: '2027-06-14' },
    { validFrom: '2027-06-15', validTo: '2027-06-15' }, { validFrom: '2027-01-01', validTo: '2027-03-01' },
  ];
  it.each(['2027-06-15', '2026-12-31', '2027-12-31'])('the condition mark on %s', (today) => {
    for (const t of sets) {
      const server = serverCondition({ validFrom: termsDay(t.validFrom ?? null), validTo: termsDay(t.validTo ?? null) }, today);
      expect(webCondition(t, today)).toBe(server);
    }
  });

  it('every condition has a mark', () => {
    expect(Object.keys(CONDITION_MARK).sort()).toEqual(['expired', 'in_effect', 'not_yet', 'open']);
    expect(CONDITION_MARK.expired.label).toBe('Expired');
    expect(CONDITION_MARK.in_effect.label).toBe('Valid now');
  });

  it('the from–to search keeps a set whose valid period touches the range', () => {
    const q1 = { validFrom: '2027-01-01', validTo: '2027-03-31' };
    expect(termsInRange(q1, '2027-03-01', '2027-04-30')).toBe(true);
    expect(termsInRange(q1, '2027-04-01', '2027-04-30')).toBe(false);
    expect(termsInRange(q1, undefined, '2026-12-31')).toBe(false);
    expect(termsInRange(q1, '2026-01-01')).toBe(true);
    expect(termsInRange({}, '2030-01-01', '2030-01-31')).toBe(true); // no dates = in every range
    expect(termsInRange({ validTo: '2027-01-01' }, '2027-01-01', '2027-01-01')).toBe(true);
  });

  it('the same refusal and words as the server', () => {
    expect(validityError({ validFrom: '2027-02-01', validTo: '2027-01-31' }))
      .toBe(termsValidityError(termsDay('2027-02-01'), termsDay('2027-01-31')));
    expect(validityError({ validFrom: '2027-01-31', validTo: '' })).toBe('');
    const fmt = (s: string) => `<${s}>`;
    expect(validityLabel({ validFrom: '2027-01-01', validTo: '2027-12-31' }, fmt)).toBe('<2027-01-01> – <2027-12-31>');
    expect(validityLabel({ validFrom: '2027-01-01' }, fmt)).toBe('From <2027-01-01>');
    expect(validityLabel({ validTo: '2027-12-31' }, fmt)).toBe('Until <2027-12-31>');
    expect(validityLabel({}, fmt)).toBe('');
  });
});

describe('Standard Terms: the list', () => {
  const terms = WEB('components', 'PromotionTermsTemplates.tsx');

  it('each set shows its files in the shared panel, with who uploaded them', () => {
    expect(terms).toContain('<Attachments key={`${r.id}-${filesVersion}`} entity="promotion_terms_template" id={r.id} label="Files" dense readOnly />');
    expect(terms).toContain('const seesFiles = isApprover(effectiveRole(user));');
  });

  it('opening a set is what records it as received, and who received it is listed with their photo', () => {
    expect(terms).toContain('api.get<TermsTemplate>(`/agency-promotions/terms-templates/${r.id}`)');
    expect(terms).toContain('api.get<TermsRead[]>(`/agency-promotions/terms-templates/${r.id}/reads`)');
    expect(terms).toContain('<StaffName name={x.userName ?? \'Unknown\'} userId={x.userId} inline size={22} />');
  });

  it('valid dates are edited, checked and sent; the quick buttons leave them alone', () => {
    expect(terms).toContain('validFrom: form.validFrom || null, validTo: form.validTo || null,');
    expect(terms).toContain('disabled={saving || !form.name.trim() || !form.body.trim() || !!dateProblem}');
    const patch = terms.slice(terms.indexOf('const patch = async'), terms.indexOf('const view = async'));
    expect(patch).not.toContain('validFrom');
  });

  it('the from–to search and the condition mark are on the list', () => {
    expect(terms).toContain('termsInRange(r, rangeFrom || undefined, rangeTo || undefined)');
    expect(terms).toContain('<Chip size="small" variant="outlined" color={mark(r).color} label={mark(r).label} />');
    expect(terms).toContain('{shown.length} of {rows.length} valid in that range');
  });

  it('a default outside its dates is said, not silently replaced', () => {
    expect(terms).toContain('{inForce.outOfDate && (');
  });
});

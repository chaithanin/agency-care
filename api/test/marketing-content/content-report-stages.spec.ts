import { readFileSync } from 'fs';
import { join } from 'path';
import { GUIDE_MAX, reportLineOf } from '../../src/marketing-content/report-line.rules';
import { OPEN, type KindedFile } from '../../src/marketing-content/marketing-content.rules';
import { WORK_STAGES, postLinks, stageLists } from '../../../web/src/pages/marketing/contentStages';
import { STEPS } from '../../../web/src/pages/marketing/contentPlanner';

/**
 * The Marketing reports' section boxes and the lists they open (owner, 2027-01-02, three phone
 * screenshots of Content Planner → Reports and a Content item):
 *   - "fix the meaning of title of the stage of the work in each box - Creative briefs - pending
 *     creative - Waiting approve - ready and approve - published - report of post published link to
 *     social media and can show us the figures of conversation"
 *   - "show some data list report to guide and the photo if something is attached, it needs to show
 *     the visual as we doing creative. Need to look smart view list easy information"
 *   - the strip of a Content item: "change to be 'For approval'"
 *   - "Photos and design files" of a Content item: "show here any photos or visual attachments, we are
 *     creative, need to view and see the content"
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing');
const page = readFileSync(join(WEB, 'ContentReports.tsx'), 'utf8');
const gallery = readFileSync(join(WEB, 'ContentGallery.tsx'), 'utf8');
const itemDialog = readFileSync(join(WEB, 'ContentItemDialog.tsx'), 'utf8');
const service = readFileSync(join(__dirname, '..', '..', 'src', 'marketing-content', 'marketing-content.service.ts'), 'utf8');

describe('the stages of the work in each section box', () => {
  it('are the owner\'s six, in the order work moves', () => {
    expect(WORK_STAGES.map((s) => s.label)).toEqual(['Creative brief', 'Pending creative', 'For approval', 'Ready & approved', 'Published', 'Post report']);
  });

  it('every open status is in exactly one of the first four, so they add up to all open work', () => {
    const open = WORK_STAGES.flatMap((s) => s.statuses ?? []);
    expect([...open].sort()).toEqual([...OPEN].sort());
    expect(new Set(open).size).toBe(open.length);
  });

  it('sorts a section\'s items by their status now; Post report is what went out with a link', () => {
    const items = {
      a: { id: 'a', status: 'draft' as const },
      b: { id: 'b', status: 'copy_ready' as const },
      c: { id: 'c', status: 'changes_asked' as const },
      d: { id: 'd', status: 'design_ready' as const },
      e: { id: 'e', status: 'waiting_approval' as const },
      f: { id: 'f', status: 'approved' as const },
      g: { id: 'g', status: 'published' as const, publishedUrl: 'https://www.facebook.com/p/1' },
      h: { id: 'h', status: 'published' as const, publishedUrl: null },
      i: { id: 'i', status: 'published' as const, publishedUrl: 'posted on Facebook' },
    };
    const s = stageLists(['a', 'b', 'c', 'd', 'e', 'f', 'gone'], ['g', 'h', 'i'], items);
    expect(s).toEqual({ brief: ['a'], creative: ['b', 'c'], approval: ['d', 'e'], ready: ['f'], published: ['g', 'h', 'i'], postReport: ['g'] });
  });

  it('a post\'s links: each web address once, in the order pasted; nothing else is offered as one', () => {
    expect(postLinks(' https://www.instagram.com/p/abc ')).toEqual(['https://www.instagram.com/p/abc']);
    expect(postLinks('https://a.test/1\nhttps://b.test/2, https://a.test/1')).toEqual(['https://a.test/1', 'https://b.test/2']);
    expect(postLinks('instagram post 3')).toEqual([]);
    expect(postLinks('javascript:alert(1)')).toEqual([]);
    expect(postLinks(null)).toEqual([]);
  });

  it('the page draws the six boxes, and keeps how late it runs as a line under them', () => {
    expect(page).toContain('{WORK_STAGES.map((st) => {');
    expect(page).toContain("onClick={() => open(`${s.name}: ${st.label.toLowerCase()}`, ids, st.key === 'postReport')} />");
    expect(page).toContain('label={`${s.late.length} late now`}');
    expect(page).toContain('label={`${s.postedLate.length} out after its day`}');
    expect(page).toContain('label={`Late steps ${s.stepsLate} of ${s.steps}`}');
    // the old boxes are gone
    expect(page).not.toContain('label="Done / posted"');
    expect(page).not.toContain('label="To go out"');
  });

  it('the figures of each post are not made up: the list says they are not connected yet', () => {
    expect(page).toContain('Figures for each post (reactions, comments, messages) are not connected yet');
  });
});

describe('a line of the list a figure opens', () => {
  const file = (id: string, kind: KindedFile['kind'], name = `${id}.jpg`): KindedFile =>
    ({ id, entityId: 'x', name, contentType: kind === 'image' ? 'image/jpeg' : 'application/pdf', size: 1, uploadedById: null, createdAt: new Date(), kind, type: kind });
  const base = { category: 'brand', channels: ['facebook', 'instagram'], copyText: '', visualGuide: '', canvaUrl: null as string | null };

  it('carries the first photo as its visual, and how many files it has', () => {
    const l = reportLineOf(base, [file('p1', 'image'), file('p2', 'image'), file('d1', 'pdf', 'brief.pdf')]);
    expect(l).toMatchObject({ cover: { id: 'p1', name: 'p1.jpg' }, files: 3, category: 'brand', channels: ['facebook', 'instagram'], canva: false });
    expect(reportLineOf(base, [file('d1', 'pdf', 'brief.pdf')]).cover).toBeNull();
  });

  it('a piece of the copy guides the reader; the brief while there is no copy yet', () => {
    expect(reportLineOf({ ...base, copyText: 'New year,\n  new home', visualGuide: 'Fireworks' }, [])).toMatchObject({ guide: 'New year, new home', guideIs: 'copy' });
    expect(reportLineOf({ ...base, visualGuide: 'Fireworks over the sea' }, [])).toMatchObject({ guide: 'Fireworks over the sea', guideIs: 'brief' });
    expect(reportLineOf(base, [])).toMatchObject({ guide: null, guideIs: null });
    const long = reportLineOf({ ...base, copyText: 'ก'.repeat(500) }, []).guide!;
    expect([...long].length).toBe(GUIDE_MAX);
    expect(long.endsWith('…')).toBe(true);
  });

  it('a Canva design stands in for the visual while there is no photo', () => {
    expect(reportLineOf({ ...base, canvaUrl: 'https://www.canva.com/design/DAFxyz123/view' }, []).canva).toBe(true);
    expect(reportLineOf({ ...base, canvaUrl: 'not a link' }, []).canva).toBe(false);
  });

  it('the report sends each item\'s line, its files read in one go, and a link only once it went out', () => {
    expect(service).toContain('...reportLineOf(i, filesOf.get(i.id) ?? []),');
    expect(service).toContain("publishedUrl: i.status === 'published' ? i.publishedUrl ?? null : null,");
    expect(service).toMatch(/const fileRows = items\.length \? await this\.prisma\.attachment\.findMany\(\{\s+where: \{ entity: CONTENT_ENTITY, entityId: \{ in: items\.map\(\(i\) => i\.id\) \} \}/);
  });

  it('the page shows the visual, the facts, the people with their faces and the post\'s link, full screen on a phone', () => {
    expect(page).toContain('<ReportLine key={it.id} it={it} meta={meta} late={lateIds.has(it.id)} onOpen={onOpen} />');
    expect(page).toContain('{it.cover ? <Picture id={it.cover.id} alt={`Visual of ${it.title}`} />');
    expect(page).toContain('<StaffName key={p.id} name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} variant="caption" />');
    expect(page).toContain('fullScreen={phone}');
    // the link sits beside the line's button, never inside it
    expect(page).toContain('{/* the post on the social media, beside the line and not inside its button */}');
  });
});

describe('the strip of a Content item', () => {
  it('says "For approval" for the approval step', () => {
    expect(STEPS.map((s) => s.label)).toEqual(['Draft', 'Copy', 'Design', 'For approval', 'Approved', 'Published']);
  });
});

describe('the photos of a Content item, seen as pictures', () => {
  it('the item shows its visuals above the list of files, once it has any', () => {
    expect(itemDialog).toContain("{item && (item.attachments?.length ?? 0) > 0 && (");
    expect(itemDialog).toContain('<ContentGallery itemId={item.id} title={item.title} files={item.attachments ?? []} />');
    // adding and removing files stays where it was
    expect(itemDialog).toContain('<Attachments entity="marketing_content" id={item.id} label="Photos and design files"');
  });

  it('every photo is a tile fetched with the reader\'s own token; a video or PDF a tile with its mark', () => {
    expect(gallery).toContain("const shown = m.order.filter((f) => f.kind !== 'file');");
    expect(gallery).toContain("{f.kind === 'image' ? <Picture id={f.id} alt={f.name} /> : (");
    expect(gallery).not.toMatch(/<img[^>]+src=\{?["'`]http/);
  });

  it('a tile opens the full-size viewer through every file, and Back closes it', () => {
    expect(gallery).toContain("usePageState<{ id: string; at: number } | null>('content.itemGallery', null, { step: true })");
    expect(gallery).toContain('<FileViewer key={itemId} title={title} files={m.order} start={viewAt.at} onClose={() => setViewAt(null)} />');
  });
});

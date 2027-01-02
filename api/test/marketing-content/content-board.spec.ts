import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_CATEGORIES, MAX_TAGGED, UNTITLED, afterAction, cardFilesOf, cleanItem, decide, decideMove, dutiesOf, editEffect, fileKind, fileTypeLabel, flowOf,
  latestUpdate, mayWorkOnContent, moveOptions, movePath, personLine, taggedLineOn, type ItemState,
} from '../../src/marketing-content/marketing-content.rules';
import {
  backToDraftWarning, cardMedia, dropOutcome, fileSize, needsLink, seeMoreRows, whenShort, type CardFile, type ContentItem,
} from '../../../web/src/pages/marketing/contentPlanner';

/**
 * The Content Planner's Board as a pipeline (owner, 2026-12-31):
 *
 *   "Please fix it that its can be similar to pipline that we can drag it to next step and inside the box
 *    we can see the visual and updates see more option and data .. so easely we can move stage"
 *
 * A dragged card takes the same steps as the item's buttons, each checked by the same rules; a drop that
 * breaks one goes back with the reason. The card shows its visual, its newest update, and "See more".
 */

const writer = { id: 'writer', role: 'marketing' };
const designer = { id: 'designer', role: 'marketing' };
const boss = { id: 'boss', role: 'manager' };
const other = { id: 'other', role: 'manager' };
const teammate = { id: 'teammate', role: 'marketing' };
const item = (over: Partial<ItemState> = {}): ItemState => ({
  status: 'draft', ownerId: 'writer', designerId: 'designer', approverId: 'boss', createdById: 'writer',
  copyText: 'Sea view from 2.9M', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit', channels: ['facebook'],
  title: 'Sea view launch', category: 'project', ...over,
});

describe('which column a card may be dropped on', () => {
  it('the next column is one step: the action between them', () => {
    expect(movePath('draft', 'copy_ready')).toEqual({ actions: ['copy_ready'] });
    expect(movePath('copy_ready', 'design_ready')).toEqual({ actions: ['design_ready'] });
    expect(movePath('design_ready', 'waiting_approval')).toEqual({ actions: ['submit'] });
    expect(movePath('waiting_approval', 'approved')).toEqual({ actions: ['approve'] });
    expect(movePath('waiting_approval', 'changes_asked')).toEqual({ actions: ['ask_changes'] });
    expect(movePath('approved', 'published')).toEqual({ actions: ['publish'] });
    // the changes made, it goes straight to wherever it now is
    expect(movePath('changes_asked', 'waiting_approval')).toEqual({ actions: ['submit'] });
  });

  it('further ahead through the making of it: each step in turn', () => {
    expect(movePath('draft', 'design_ready')).toEqual({ actions: ['copy_ready', 'design_ready'] });
    expect(movePath('draft', 'waiting_approval')).toEqual({ actions: ['copy_ready', 'design_ready', 'submit'] });
    expect(movePath('copy_ready', 'waiting_approval')).toEqual({ actions: ['design_ready', 'submit'] });
  });

  it('back to any stage of its making: to Draft, then on to it (owner, 2027-01-02: "Free while it\'s made", forward or back)', () => {
    expect(movePath('design_ready', 'copy_ready')).toEqual({ actions: ['to_draft', 'copy_ready'] });
    expect(movePath('waiting_approval', 'design_ready')).toEqual({ actions: ['to_draft', 'copy_ready', 'design_ready'] });
    expect(movePath('approved', 'design_ready')).toEqual({ actions: ['to_draft', 'copy_ready', 'design_ready'] });
    expect(movePath('approved', 'waiting_approval')).toEqual({ actions: ['to_draft', 'copy_ready', 'design_ready', 'submit'] });
    // a type without a step skips its column on the way back too
    expect(movePath('waiting_approval', 'copy_ready', flowOf('report'))).toEqual({ actions: ['to_draft', 'copy_ready'] });
  });

  it('NEGATIVE: never past the approver, never out of Published', () => {
    expect(movePath('draft', 'approved')).toEqual({ refused: expect.stringMatching(/Its approver approves it \(with none chosen, a manager\)/) });
    expect(movePath('design_ready', 'changes_asked')).toEqual({ refused: expect.stringMatching(/Its approver asks for changes/) });
    expect(movePath('copy_ready', 'published')).toEqual({ refused: 'It can be marked published once it is approved' });
    expect(movePath('published', 'approved')).toEqual({ refused: 'Published content stays published' });
    expect(movePath('published', 'copy_ready')).toEqual({ refused: 'Published content stays published' });
    expect(movePath('cancelled', 'copy_ready')).toEqual({ refused: expect.stringMatching(/cancelled: reopen it first/) });
    expect(movePath('published', 'draft')).toEqual({ refused: 'Published content stays published: it cannot go back to Draft' });
    expect(movePath('draft', 'draft')).toEqual({ refused: 'It is already in Draft' });
    expect(movePath('draft', 'somewhere')).toEqual({ refused: 'Choose a column to move it to' });
  });
});

const BEFORE_PUBLISHED = ['copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved'];
const helper = { id: 'helper', role: 'sales' }; // tagged on the item, outside the marketing team
const maker = { id: 'maker', role: 'marketing' };
const superAdmin = { id: 'root', role: 'super_admin' };

describe('back to Draft (owner, 2026-12-31: "Allow dragging back to Draft")', () => {
  it('from every stage before Published it is one step back', () => {
    for (const s of BEFORE_PUBLISHED) expect(movePath(s, 'draft')).toEqual({ actions: ['to_draft'] });
    // a cancelled card still goes to Draft by being reopened, as before
    expect(movePath('cancelled', 'draft')).toEqual({ actions: ['reopen'] });
  });

  it('anyone on the item may take it back - writer, designer, approver, maker, tagged - and a manager', () => {
    for (const s of BEFORE_PUBLISHED) {
      const it = item({ status: s, createdById: 'maker', taggedIds: ['helper'] });
      for (const a of [writer, designer, boss, maker, helper, other, superAdmin]) {
        expect([s, a.id, decideMove(it, 'draft', a)]).toEqual([s, a.id, expect.objectContaining({ to: 'draft', actions: ['to_draft'] })]);
      }
    }
  });

  it('NEGATIVE: a Published card cannot be dragged back, whoever drags it, and its button is never offered', () => {
    const pub = item({ status: 'published', createdById: 'maker', taggedIds: ['helper'] });
    for (const a of [writer, designer, boss, maker, helper, other, superAdmin]) {
      expect(decideMove(pub, 'draft', a)).toEqual({ refused: 'Published content stays published: it cannot go back to Draft' });
      // pressed some other way, the action itself refuses too
      expect(decide('to_draft', pub, a)).toEqual({ refused: 'An item that is Published cannot be moved back to Draft' });
    }
    expect(moveOptions(pub, writer, 1).find((o) => o.to === 'draft')).toEqual({ to: 'draft', missing: 'Published content stays published: it cannot go back to Draft', asks: null, late: 0, due: null });
  });

  it('NEGATIVE: a teammate who is not on the item cannot take it back', () => {
    for (const s of BEFORE_PUBLISHED) {
      expect(decideMove(item({ status: s }), 'draft', teammate)).toEqual({ refused: 'Only the people on this item, or a manager, can take it back to Draft' });
    }
  });

  it('it asks first only when it undoes what the approver has: an approval, or a request waiting for them', () => {
    expect(decideMove(item({ status: 'approved' }), 'draft', writer)).toMatchObject({ asks: 'confirm' });
    expect(decideMove(item({ status: 'waiting_approval' }), 'draft', writer)).toMatchObject({ asks: 'confirm' });
    for (const s of ['copy_ready', 'design_ready', 'changes_asked']) expect(decideMove(item({ status: s }), 'draft', writer)).toMatchObject({ asks: null });
    expect(backToDraftWarning('approved')).toMatch(/approval no longer counts/);
    expect(backToDraftWarning('waiting_approval')).toMatch(/request is taken back/);
    expect(backToDraftWarning('copy_ready')).toBeNull();
  });

  it('an approval already given no longer counts, as when its copy is edited; a request waiting is taken back', () => {
    const now = new Date('2026-12-31T05:00:00Z');
    // an edit of an approved item's copy: a new version, to be approved again (the service clears the decision)
    expect(editEffect('approved', ['copyText'])).toEqual({ to: 'design_ready', reapprove: true });
    expect(afterAction('to_draft', { version: 2, status: 'approved' }, 'writer', {}, now))
      .toEqual({ submittedAt: null, decidedAt: null, decidedById: null, decisionNote: null, version: 3 });
    // nothing was decided yet: the version stays, so the next decision is still this version's only one
    expect(afterAction('to_draft', { version: 2, status: 'waiting_approval' }, 'writer', {}, now)).toEqual({ submittedAt: null });
    // changes asked: the note of what to change stays with it
    expect(afterAction('to_draft', { version: 3, status: 'changes_asked' }, 'writer', {}, now)).toEqual({ submittedAt: null });
  });
});

describe('people tagged on an item (owner, 2026-12-31: "can tag few people on 1 plan")', () => {
  const CATS = DEFAULT_CATEGORIES.map((c) => c.code);
  const base = { title: 'Sea view launch', category: 'project', ownerId: 'writer', designerId: 'designer', approverId: 'boss' };

  it('each once, never the writer, designer or approver, who are on it already; kept when not sent', () => {
    expect(cleanItem({ ...base, taggedIds: ['helper', 'helper', ' nok ', 'writer', 'designer', 'boss'] }, CATS).value?.taggedIds).toEqual(['helper', 'nok']);
    expect(cleanItem({ title: 'x' }, CATS, { ...base, taggedIds: ['helper'] } as never).value?.taggedIds).toEqual(['helper']);
    expect(cleanItem({ taggedIds: [] }, CATS, { ...base, taggedIds: ['helper'] } as never).value?.taggedIds).toEqual([]);
    // somebody tagged who is then made the designer is simply on it as the designer
    expect(cleanItem({ designerId: 'helper' }, CATS, { ...base, taggedIds: ['helper'] } as never).value).toMatchObject({ designerId: 'helper', taggedIds: [] });
    // tagging somebody is enough to save a draft (owner, 2026-12-31: part-filled items save)
    expect(cleanItem({ ownerId: 'writer', taggedIds: ['helper'] }, CATS).value).toMatchObject({ title: UNTITLED, taggedIds: ['helper'] });
  });

  it(`NEGATIVE: at most ${MAX_TAGGED}, a list of people only`, () => {
    const many = Array.from({ length: MAX_TAGGED + 1 }, (_, i) => `p${i}`);
    expect(cleanItem({ ...base, taggedIds: many }, CATS).problems).toEqual([`Tag at most ${MAX_TAGGED} people on one item`]);
    expect(cleanItem({ ...base, taggedIds: many.slice(0, MAX_TAGGED) }, CATS).problems).toEqual([]);
    expect(cleanItem({ ...base, taggedIds: 'helper' }, CATS).problems).toEqual(['The people tagged are not a list']);
    expect(cleanItem({ ...base, taggedIds: ['helper', 7] }, CATS).problems).toEqual(['One of the people tagged is not a person']);
    expect(cleanItem({ ...base, taggedIds: [''] }, CATS).problems).toEqual(['One of the people tagged is not a person']);
  });

  it('they may open it and move it along, but never decide it, cancel it, or be its approver', () => {
    expect(mayWorkOnContent(helper, { ...item(), taggedIds: ['helper'] })).toBe(true);
    expect(mayWorkOnContent(helper, item())).toBe(false);
    expect(decideMove(item({ taggedIds: ['helper'] }), 'waiting_approval', helper)).toMatchObject({ to: 'waiting_approval' });
    expect(decideMove(item(), 'waiting_approval', helper)).toEqual({ refused: 'Only the people on this item, or a manager, can move it' });
    expect(decideMove(item({ status: 'waiting_approval', taggedIds: ['helper'] }), 'approved', helper)).toEqual({ refused: 'Only the approver picked for this item can decide it' });
    expect(decideMove(item({ taggedIds: ['helper'] }), 'cancelled', helper)).toEqual({ refused: 'Only its writer, whoever made it, or a manager can do that' });
  });

  it('the people tagged may still change after it is published; not while it is cancelled', () => {
    expect(editEffect('published', ['taggedIds'])).toEqual({ to: null, reapprove: false });
    expect(editEffect('waiting_approval', ['taggedIds'])).toEqual({ to: null, reapprove: false });
    expect(editEffect('cancelled', ['taggedIds'])).toEqual({ refused: 'This item is cancelled. Reopen it first' });
    expect(editEffect('published', ['taggedIds', 'copyText'])).toEqual({ refused: expect.stringMatching(/Only its budget and who is tagged can change/) });
  });

  it('it shows in their duties, with what it waits for and when; the Team report counts only their own work', () => {
    const tagged = {
      id: 'i1', title: 'Sea view launch', status: 'draft', ownerId: 'writer', designerId: 'designer', approverId: 'boss', taggedIds: ['helper', 'designer'],
      publishAt: new Date('2027-01-05T03:00:00Z'), copyDueOn: new Date('2027-01-02T00:00:00Z'), designDueOn: new Date('2027-01-03T00:00:00Z'),
      publishedAt: null, decidedAt: null, decidedById: null,
    };
    expect(taggedLineOn('helper', tagged)).toEqual({ label: 'Tagged · waits for the copy', due: '2027-01-02' });
    expect(taggedLineOn('helper', { ...tagged, status: 'copy_ready' })).toEqual({ label: 'Tagged · waits for the design', due: '2027-01-03' });
    expect(taggedLineOn('helper', { ...tagged, status: 'waiting_approval' })).toEqual({ label: 'Tagged · waits for the approver', due: '2027-01-05' });
    expect(taggedLineOn('helper', { ...tagged, status: 'published' })).toBeNull();
    expect(taggedLineOn('nobody', tagged)).toBeNull();
    expect(dutiesOf('helper', [tagged], '2027-01-03', { tagged: true })).toEqual([
      { itemId: 'i1', title: 'Sea view launch', status: 'draft', kind: 'tagged', label: 'Tagged · waits for the copy', due: '2027-01-02', overdue: true, today: false },
    ]);
    // their own duty on it comes once, not again as a tag
    expect(dutiesOf('designer', [tagged], '2027-01-01', { tagged: true }).map((d) => d.kind)).toEqual(['design']);
    // without `tagged` (the Team report, the morning count) a tag is nobody's late work
    expect(dutiesOf('helper', [tagged], '2027-01-03')).toEqual([]);
    expect(personLine('helper', [tagged], '2027-01-03', '2027-01-01', '2027-01-31')).toMatchObject({ overdue: 0, open: 0 });
  });
});

describe('a drop is checked as the buttons are', () => {
  it('a finished draft goes to Waiting for approval in one drop', () => {
    expect(decideMove(item(), 'waiting_approval', writer, { files: 0 })).toEqual({ to: 'waiting_approval', actions: ['copy_ready', 'design_ready', 'submit'], froms: ['draft', 'copy_ready', 'design_ready'], asks: null });
  });

  it('NEGATIVE: it stops at the first step still missing something, with that step\'s reason', () => {
    // nothing typed in first while it is made (owner, 2027-01-02): no copy, no design, no approver chosen
    expect(decideMove(item({ copyText: '', canvaUrl: null, approverId: null }), 'waiting_approval', writer)).toMatchObject({ to: 'waiting_approval', actions: ['copy_ready', 'design_ready', 'submit'] });
    expect(decideMove(item({ title: 'Untitled' }), 'waiting_approval', writer)).toEqual({ refused: 'Give it a title first' });
    expect(decideMove(item({ category: '' }), 'waiting_approval', writer)).toEqual({ refused: 'Choose a category first' });
  });

  it('NEGATIVE: who may move it is who may press the button', () => {
    expect(decideMove(item(), 'copy_ready', teammate)).toEqual({ refused: 'Only the people on this item, or a manager, can move it' });
    expect(decideMove(item(), 'copy_ready', designer)).toMatchObject({ to: 'copy_ready' });
    expect(decideMove(item(), 'copy_ready', other)).toMatchObject({ to: 'copy_ready' });
    const waiting = item({ status: 'waiting_approval' });
    expect(decideMove(waiting, 'approved', writer)).toEqual({ refused: 'The person who writes it cannot decide it' });
    expect(decideMove(waiting, 'approved', other)).toEqual({ refused: 'Only the approver picked for this item can decide it' });
    expect(decideMove(waiting, 'approved', boss)).toMatchObject({ to: 'approved' });
  });

  it('asking for changes asks for the note, publishing for the link: asked on the drop, still required on the server', () => {
    const waiting = item({ status: 'waiting_approval' });
    expect(decideMove(waiting, 'changes_asked', boss, {}, true)).toEqual({ to: 'changes_asked', actions: ['ask_changes'], froms: ['waiting_approval'], asks: 'note' });
    expect(decideMove(waiting, 'changes_asked', boss)).toEqual({ refused: 'Say what needs to change' });
    expect(decideMove(waiting, 'changes_asked', boss, { note: 'Bigger price' })).toMatchObject({ to: 'changes_asked' });
    const approved = item({ status: 'approved' });
    expect(decideMove(approved, 'published', writer, {}, true)).toMatchObject({ asks: 'url' });
    expect(decideMove(approved, 'published', writer)).toEqual({ refused: 'Paste the link to what was published' });
    // asking skips only the note and the link: who may still counts
    expect(decideMove(waiting, 'changes_asked', writer, {}, true)).toEqual({ refused: 'The person who writes it cannot decide it' });
  });

  it('every column is listed for the card, each allowed or with its reason', () => {
    const opts = moveOptions(item({ canvaUrl: null }), writer, 0);
    const by = Object.fromEntries(opts.map((o) => [o.to, o]));
    expect(Object.keys(by)).toEqual(['copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'approved', 'published', 'cancelled']);
    expect(by.copy_ready).toEqual({ to: 'copy_ready', missing: null, asks: null, late: 0, due: null });
    expect(by.design_ready.missing).toBeNull();
    expect(by.approved.missing).toMatch(/Its approver approves it/);
    expect(by.cancelled).toEqual({ to: 'cancelled', missing: null, asks: 'confirm', late: 0, due: null });
  });
});

describe('the newest update on a card', () => {
  const t = (iso: string) => new Date(iso);
  it('the later of the last chat line and the last change, with who', () => {
    const chat = { authorId: 'designer', body: 'Uploaded\n the  photo', createdAt: t('2026-12-31T02:00:00Z') };
    const moved = { userId: 'writer', action: 'update', metadata: { action: 'submit', status: { from: 'design_ready', to: 'waiting_approval' } }, createdAt: t('2026-12-31T01:00:00Z') };
    expect(latestUpdate(chat, moved)).toEqual({ kind: 'chat', byId: 'designer', text: 'Uploaded the photo', at: chat.createdAt });
    expect(latestUpdate(chat, { ...moved, createdAt: t('2026-12-31T03:00:00Z') })).toMatchObject({ kind: 'moved', byId: 'writer', text: 'sent for approval' });
  });
  it('says what the change was: made, moved several columns, edited', () => {
    const at = t('2026-12-31T01:00:00Z');
    expect(latestUpdate(null, { userId: 'w', action: 'create', metadata: { title: 'x' }, createdAt: at })).toMatchObject({ kind: 'made', text: 'made it' });
    expect(latestUpdate(null, { userId: 'w', action: 'update', metadata: { steps: ['copy_ready', 'design_ready'], status: { from: 'draft', to: 'design_ready' } }, createdAt: at })).toMatchObject({ kind: 'moved', text: 'moved it to Design ready' });
    expect(latestUpdate(null, { userId: 'w', action: 'update', metadata: { fields: ['copyText', 'title'] }, createdAt: at })).toMatchObject({ kind: 'edited', text: 'changed the copy, the title' });
    expect(latestUpdate(null, { userId: 'w', action: 'update', metadata: { fields: ['copyText', 'title', 'hashtags', 'budget', 'project'] }, createdAt: at })).toMatchObject({ text: 'changed the copy, the title, the hashtags and 2 more' });
  });
  it('NEGATIVE: nothing yet is nothing, and odd audit data is not trusted', () => {
    expect(latestUpdate(null, null)).toBeNull();
    expect(latestUpdate(undefined, { userId: null, action: 'update', metadata: { fields: ['<script>', 42], status: { to: 'nowhere' } }, createdAt: t('2026-12-31T01:00:00Z') })).toMatchObject({ text: 'changed it', byId: null });
  });
});

describe('the page: what a card shows and a drop does', () => {
  const card = (over: Partial<ContentItem> = {}) => ({
    status: 'draft', copyText: 'Line one\nLine two', hashtags: '#Pattaya', visualGuide: '1080x1350, sea photo', channels: ['facebook', 'line'],
    approach: 'paid', approachLabel: 'Paid / boosted', project: 'The Panora', copyDueOn: '2027-01-02', designDueOn: '2027-01-03',
    budget: 1500, budgetNote: 'Boost 7 days', files: 2, decisionNote: null,
    moves: [{ to: 'copy_ready', missing: null, asks: null }, { to: 'design_ready', missing: 'Paste the Canva link or add the design file first', asks: null }],
    ...over,
  }) as unknown as ContentItem;

  it('a drop on a column it may not go to is refused with the server\'s reason; one it may, made', () => {
    expect(dropOutcome(card(), 'copy_ready')).toEqual({ asks: null, late: 0, due: null });
    expect(dropOutcome(card(), 'design_ready')).toEqual({ refused: 'Paste the Canva link or add the design file first' });
    // NEGATIVE: a column the server did not list is refused too, never let through
    expect(dropOutcome(card(), 'published')).toEqual({ refused: 'It cannot go there' });
    expect(dropOutcome(card(), 'draft')).toBeNull();
  });

  it('"See more" has the copy, the guideline, the days and the money, and leaves out what is empty', () => {
    const rows = seeMoreRows(card(), (c) => ({ facebook: 'Facebook', line: 'LINE' })[c] ?? c);
    // the files are not a row of their own: See more lists each one, with its size and who put it there
    expect(rows.map((r) => r.label)).toEqual(['Copy', 'Hashtags', 'Visual guideline', 'Channels', 'Approach', 'Project', 'Copy due', 'Design due', 'Budget']);
    expect(rows.find((r) => r.label === 'Channels')?.text).toBe('Facebook, LINE');
    expect(rows.find((r) => r.label === 'Budget')?.text).toBe('฿1,500 · Boost 7 days');
    const bare = seeMoreRows(card({ copyText: '', hashtags: null, visualGuide: '', channels: [], approach: 'organic', project: null, copyDueOn: null, designDueOn: null, budget: null, files: 0 }), (c) => c);
    expect(bare).toEqual([]);
    expect(seeMoreRows(card({ status: 'changes_asked', decisionNote: 'Bigger price' }), (c) => c).at(-1)).toEqual({ label: 'Changes asked', text: 'Bigger price' });
  });

  it('when an update happened reads short, in Bangkok time', () => {
    expect(whenShort('2026-12-31T02:12:00Z', '2026-12-31')).toBe('09:12');
    expect(whenShort('2026-12-30T02:12:00Z', '2026-12-31')).toBe('Yesterday');
    expect(whenShort('2026-12-24T02:12:00Z', '2026-12-31')).toBe('24 Dec');
    expect(whenShort('2026-12-30T18:30:00Z', '2026-12-31')).toBe('01:30'); // already the 31st in Bangkok
    expect(whenShort('not a date')).toBe('');
  });

  it('a link is asked for only where the post has one', () => {
    expect(needsLink(['facebook'])).toBe(true);
    expect(needsLink(['print', 'other'])).toBe(false);
    expect(needsLink([])).toBe(false);
  });
});

describe('the Board, read as source', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', ...p), 'utf8');
  const board = WEB('src', 'pages', 'marketing', 'ContentBoard.tsx');
  const page = WEB('src', 'pages', 'marketing', 'ContentPlannerPage.tsx');

  it('drags with the library the Leads, New Acquisition and Online Leads boards use: no new one', () => {
    expect(board).toContain("from 'react-beautiful-dnd'");
    for (const other of ['DealsPage.tsx', 'AgencyAcquisitionPage.tsx']) expect(WEB('src', 'pages', other)).toContain("from 'react-beautiful-dnd'");
    const pkg = JSON.parse(WEB('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    const all = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((d) => !d.startsWith('@types/'));
    expect(all.filter((d) => /dnd|drag|sortable/i.test(d))).toEqual(['react-beautiful-dnd']);
    expect(page).toContain("import { BoardView, Face } from './ContentBoard';");
  });

  it('a refused drop goes back with its reason before anything is sent; a failed one goes back too', () => {
    const moveTo = board.slice(board.indexOf('const moveTo = async'), board.indexOf('const start = '));
    expect(moveTo).toContain("if ('refused' in o) { toast.error(o.refused); return; }");
    expect(moveTo.indexOf("toast.error(o.refused)")).toBeLessThan(moveTo.indexOf('commit('));
    const commit = board.slice(board.indexOf('const commit = async'), board.indexOf('const moveTo = async'));
    expect(commit).toContain('api.patch<ContentItem>(`/marketing-content/items/${it.id}/stage`');
    expect(commit).toMatch(/catch \(e\) \{\s*onLocal\(it\);/);
  });

  it('a move back asks first, saying what it undoes, never as a Cancel; the people tagged show on the card with their faces', () => {
    const moveTo = board.slice(board.indexOf('const moveTo = async'), board.indexOf('const start = '));
    expect(moveTo).toContain("const yes = to === 'cancelled'");
    expect(moveTo).toContain('title: `Back to ${SHORT_STATUS[to]}: “${it.title}”?`, message: backToDraftWarning(it.status)');
    expect(moveTo.indexOf('confirmAction')).toBeLessThan(moveTo.indexOf('if (!yes) return;'));
    // back into its making, a late step still asks why
    expect(moveTo).toContain("if (o.late > 0 && to !== 'cancelled') { setAsk(");
    expect(board).toContain('<TaggedFaces people={it.tagged ?? []} />');
    expect(board).toContain('<Face key={p.id} p={p} title="Tagged" />');
    expect(board).toContain('aria-label={`Tagged: ${people.map((p) => p.name).join(\', \')}`}');
  });

  it('the item tags people with faces, saved with it; My duties shows tagged items with the @ of a chat tag', () => {
    const dialog = WEB('src', 'pages', 'marketing', 'ContentItemDialog.tsx');
    expect(dialog).toContain('<TagPick value={shownTags}');
    expect(dialog).toContain('taggedIds: shownTags,');
    expect(dialog).toMatch(/taggable = staff\.filter\(\(p\) => !\[f\.ownerId, f\.designerId, f\.approverId\]\.includes\(p\.id\)\)/);
    expect(dialog).toContain("const undoes = action === 'to_draft' ? backToDraftWarning(it.status) : null;");
    // the people tagged are in the chat's @ list too
    expect(dialog).toContain('[item.owner, item.designer, item.approver, ...(item.tagged ?? [])]');
    // My duties has its own file since the reports
    expect(WEB('src', 'pages', 'marketing', 'ContentDuties.tsx')).toContain('tagged: <AlternateEmailRoundedIcon />');
  });

  it('on a phone: hold to drag, and a one-tap "Move to…" with each column\'s reason', () => {
    expect(board).toContain('Hold a card, then drag it to another column');
    expect(board).toContain('Move to…');
    expect(board).toMatch(/<MenuItem key=\{s\} disabled=\{!!why\}/);
    // the board does not snap sideways under a held card
    expect(board).toContain("scrollSnapType: held ? 'none' : 'x mandatory'");
  });

  it('"See more" opens in place; pressing the card still opens the item; Space is left to pick a card up', () => {
    expect(board).toContain('aria-expanded={more}');
    expect(board).toContain('<Collapse in={more} unmountOnExit>');
    expect(board).toContain('onClick={() => onOpen(it.id)}');
    const keys = board.slice(board.indexOf("onKeyDown={(e) => { if (e.key === 'Enter')"), board.indexOf("onKeyDown={(e) => { if (e.key === 'Enter')") + 120);
    expect(keys).not.toContain("' '");
    // its buttons do their own thing, the menu's clicks (a portal) do not reach the card
    expect(board).toContain("onClick={own(() => setMore(!more))}");
    expect(board).toContain('onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}');
  });

  it('the visual is fetched with the reader\'s token, never a stored path as a link', () => {
    const files = WEB('src', 'pages', 'marketing', 'ContentFiles.tsx');
    expect(files).toContain("api.get(`/attachments/file/${encodeURIComponent(id)}`, { responseType: 'blob' })");
    expect(board).not.toMatch(/src=\{`\/attachments/);
    expect(files).not.toMatch(/src=\{`\/attachments/);
    // the Canva preview only shows: the card under it is what is pressed and dragged
    expect(files).toContain("pointerEvents: 'none'");
  });

  it('names on a card carry a face', () => {
    expect(board).toContain('<StaffName inline bold name={u.by.name} userId={u.by.id}');
    expect(board).toContain('<StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} />');
  });
});

describe('every uploaded file on the card (owner, 2026-12-31: "every file we uploaded need to show jn the pipline board so it will he visual")', () => {
  const f = (id: string, kind: CardFile['kind'], over: Partial<CardFile> = {}): CardFile => ({
    id, name: `${id}.${kind === 'image' ? 'jpg' : kind === 'video' ? 'mp4' : kind === 'pdf' ? 'pdf' : 'docx'}`, kind, type: kind.toUpperCase(), size: 1000,
    by: { id: 'u1', name: 'Nina', photoUrl: null }, at: '2026-12-31T01:00:00Z', ...over,
  });
  const photos = (n: number) => Array.from({ length: n }, (_, i) => f(`p${i + 1}`, 'image'));

  it('knows a photo, a video and a PDF from the file type, else from the name\'s ending', () => {
    expect(fileKind('image/jpeg', 'x.jpg')).toBe('image');
    expect(fileKind('video/mp4', 'reel.mp4')).toBe('video');
    expect(fileKind('application/pdf', 'brochure')).toBe('pdf');
    expect(fileKind(null, 'Banner.PNG')).toBe('image');
    expect(fileKind('application/octet-stream', 'clip.MOV')).toBe('video');
    expect(fileKind('', 'price-list.pdf')).toBe('pdf');
    // NEGATIVE: what a browser may not draw stays a chip, never a picture that cannot show
    expect(fileKind('image/svg+xml', 'logo.svg')).toBe('file');
    expect(fileKind('image/heic', 'IMG_0001.HEIC')).toBe('file');
    expect(fileKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'brief.docx')).toBe('file');
    expect(fileKind(null, null)).toBe('file');
  });

  it('a chip says the file\'s type in a word', () => {
    expect(fileTypeLabel('application/pdf', 'brochure.pdf')).toBe('PDF');
    expect(fileTypeLabel(null, 'brief.docx')).toBe('Word');
    expect(fileTypeLabel(null, 'budget.xlsx')).toBe('Excel');
    expect(fileTypeLabel('video/mp4', 'reel.mp4')).toBe('MP4');
    expect(fileTypeLabel('image/png', 'no-ending')).toBe('Photo');
    expect(fileTypeLabel(null, '')).toBe('File');
  });

  it('puts each item\'s files in the card\'s order: photos first, oldest first, then the other files, whatever order they came in', () => {
    const at = (iso: string) => new Date(iso);
    const row = (id: string, entityId: string, contentType: string, iso: string) => ({ id, entityId, name: id, contentType, size: 1, uploadedById: null, createdAt: at(iso) });
    const by = cardFilesOf([
      row('pdf1', 'a', 'application/pdf', '2026-12-30T01:00:00Z'),
      row('img2', 'a', 'image/jpeg', '2026-12-30T03:00:00Z'),
      row('vid1', 'a', 'video/mp4', '2026-12-30T00:30:00Z'),
      row('img1', 'a', 'image/png', '2026-12-30T02:00:00Z'),
      row('imgB', 'b', 'image/png', '2026-12-29T00:00:00Z'),
    ]);
    expect(by.get('a')!.map((x) => [x.id, x.kind])).toEqual([['img1', 'image'], ['img2', 'image'], ['vid1', 'video'], ['pdf1', 'pdf']]);
    expect(by.get('b')!.map((x) => x.id)).toEqual(['imgB']);
    expect(by.get('nothing')).toBeUndefined();
  });

  it('a card with no files has no cover, no strip and no chips', () => {
    for (const none of [[], undefined]) {
      const m = cardMedia(none);
      expect(m).toMatchObject({ cover: null, thumbs: [], moreImages: 0, chips: [], moreFiles: 0, order: [] });
    }
  });

  it('a card with one photo has it as the cover, and nothing under it', () => {
    const m = cardMedia(photos(1));
    expect(m.cover?.id).toBe('p1');
    expect(m.thumbs).toEqual([]);
    expect(m.moreImages).toBe(0);
    expect(m.order.map((x) => x.id)).toEqual(['p1']);
  });

  it('a card with several photos: the first is the cover, every other one is a small picture under it', () => {
    const m = cardMedia(photos(3));
    expect(m.cover?.id).toBe('p1');
    expect(m.thumbs.map((x) => x.id)).toEqual(['p2', 'p3']);
    expect(m.moreImages).toBe(0);
    // each small picture opens the viewer at itself
    expect(m.thumbs.map((x) => m.at(x))).toEqual([1, 2]);
    // exactly as many as there is room for: all drawn, no "+N"
    const five = cardMedia(photos(5));
    expect(five.thumbs.map((x) => x.id)).toEqual(['p2', 'p3', 'p4', 'p5']);
    expect(five.moreImages).toBe(0);
  });

  it('photos that do not fit: the last place says "+N" and opens the first one not drawn', () => {
    const m = cardMedia(photos(8));
    expect(m.thumbs.map((x) => x.id)).toEqual(['p2', 'p3', 'p4']);
    expect(m.moreImages).toBe(4);
    expect(m.order[m.moreImagesAt].id).toBe('p5');
    // nothing is lost: the viewer still goes through all eight
    expect(m.order).toHaveLength(8);
    expect(1 + m.thumbs.length + m.moreImages).toBe(8);
  });

  it('other files are chips with their type, after the photos in the viewer; "+N files" when they do not fit', () => {
    const files = [f('pdf1', 'pdf'), ...photos(2), f('vid1', 'video'), f('doc1', 'file'), f('doc2', 'file')];
    const m = cardMedia(files);
    expect(m.cover?.id).toBe('p1');
    expect(m.order.map((x) => x.id)).toEqual(['p1', 'p2', 'pdf1', 'vid1', 'doc1', 'doc2']);
    expect(m.chips.map((x) => x.id)).toEqual(['pdf1']);
    expect(m.moreFiles).toBe(3);
    expect(m.order[m.moreFilesAt].id).toBe('vid1');
    expect(m.at(m.chips[0])).toBe(2);
    // two other files fit as they are
    expect(cardMedia([f('pdf1', 'pdf'), f('vid1', 'video')]).chips.map((x) => x.id)).toEqual(['pdf1', 'vid1']);
  });

  it('only other files and no photo: no cover from them, the chips say what they are', () => {
    const m = cardMedia([f('pdf1', 'pdf'), f('vid1', 'video')]);
    expect(m.cover).toBeNull();
    expect(m.thumbs).toEqual([]);
    expect(m.chips.map((x) => x.kind)).toEqual(['pdf', 'video']);
  });

  it('sizes read the way people say them', () => {
    expect(fileSize(0)).toBe('');
    expect(fileSize(900)).toBe('900 B');
    expect(fileSize(244 * 1024)).toBe('244 KB');
    expect(fileSize(2.4 * 1024 * 1024)).toBe('2.4 MB');
    expect(fileSize(25 * 1024 * 1024)).toBe('25 MB');
  });

  describe('read as source', () => {
    const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', ...p), 'utf8');
    const files = WEB('src', 'pages', 'marketing', 'ContentFiles.tsx');
    const board = WEB('src', 'pages', 'marketing', 'ContentBoard.tsx');
    const page = WEB('src', 'pages', 'marketing', 'ContentPlannerPage.tsx');
    const menu = WEB('src', 'pages', 'marketing', 'AddWorkMenu.tsx');
    const picture = files.slice(files.indexOf('export function Picture'), files.indexOf('const KIND_ICON'));

    it('NEGATIVE: a photo that cannot be fetched or drawn is a plain placeholder, never a broken image', () => {
      // a failed fetch, and a file the browser cannot draw, both end in the placeholder
      expect(picture).toContain('.catch(() => { if (live) setFailed(true); })');
      expect(picture).toContain('onError={() => setFailed(true)}');
      // the placeholder is drawn instead of the <img>, not over it
      expect(picture.indexOf('{failed ? (')).toBeGreaterThan(-1);
      expect(picture.indexOf('{failed ? (')).toBeLessThan(picture.indexOf('component="img"'));
      expect(picture).toContain('<ImageNotSupportedRoundedIcon');
      // a failure is not kept: the next look tries again
      expect(files).toContain('got.catch(() => small.delete(id));');
      // the viewer too: a file it cannot show says so
      expect(files).toContain('This file could not be shown.');
    });

    it('fetches a card\'s files only once it is on screen, four at a time, and keeps a small copy', () => {
      expect(picture).toContain('if (!seen) return undefined;');
      expect(files).toContain('new IntersectionObserver(');
      expect(files).toContain('const AT_ONCE = 4;');
      expect(files).toContain('const SMALL_EDGE = 640;');
      // the viewer lets its full files go when it closes
      expect(files).toContain('urls.current.forEach((u) => URL.revokeObjectURL(u))');
    });

    it('a picture or chip opens the viewer, not the item; the cover is still where a card is held to drag it', () => {
      expect(files).toContain('const own = (fn: () => void) => (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); fn(); };');
      expect(files).toMatch(/<ButtonBase key=\{f\.id\} onClick=\{own\(\(\) => onView\(m\.at\(f\)\)\)\}/);
      // the cover is not a <button>: the drag library does not start a drag from one
      const cover = files.slice(files.indexOf('export function ItemCover'), files.indexOf('const THUMB'));
      expect(cover).toContain('role="button"');
      expect(cover).not.toContain('<ButtonBase');
      // a Canva link with no uploads keeps the Canva preview as the cover
      expect(cover.indexOf('if (m.cover)')).toBeLessThan(cover.indexOf('if (it.canvaEmbed)'));
      // one viewer for the board, drawn outside the cards
      expect(board).toContain('<FileViewer key={viewed.id}');
      // opening it is a step: a phone's Back closes it, not the page
      expect(board).toContain("usePageState<{ id: string; at: number } | null>('content.files', null, { step: true })");
      expect(board.indexOf('<FileViewer')).toBeGreaterThan(board.indexOf('</DragDropContext>'));
      expect(board).toContain('<ItemCover it={it} onView={(i) => onView(it, i)} />');
      expect(board).toContain('<ItemFiles it={it} onView={(i) => onView(it, i)} />');
      expect(board).toContain('<FileRows it={it} onView={(i) => onView(it, i)} />');
    });

    it('the viewer goes next and previous through every file, a video plays, a PDF shows, any other file downloads', () => {
      expect(files).toContain('aria-label="Previous file"');
      expect(files).toContain('aria-label="Next file"');
      expect(files).toContain('component="video" src={ready.url} controls playsInline');
      expect(files).toContain('component="iframe" src={ready.url}');
      expect(files).toContain("if (f.kind === 'file') { setShown({ id: f.id, url: null, failed: false }); return undefined; }");
    });

    it('See more lists every file with its size and who put it there; the Calendar\'s lists show the cover', () => {
      const rows = files.slice(files.indexOf('export function FileRows'), files.indexOf('export function CoverThumb'));
      expect(rows).toContain('fileSize(f.size)');
      expect(rows).toContain('<span>·</span><StaffName inline name={f.by.name} userId={f.by.id}');
      expect(page).toContain('<CoverThumb it={it} size={32} />');
      // the day's list, in place of the list under the calendar (owner, 2027-01-02): each line's files as pictures
      const daySheet = WEB('src', 'pages', 'marketing', 'DayPlanSheet.tsx');
      expect(page).toContain('<DayPlanSheet day={sheet.day}');
      expect(daySheet).toContain('<Picture id={x.id} alt={x.name} />');
      expect(menu).toContain('{w.cover && <Box sx={{ mr: 1, display: \'flex\' }}>{w.cover}</Box>}');
      expect(page).toContain('avatar: cover');
    });
  });
});

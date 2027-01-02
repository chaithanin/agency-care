import { readFileSync } from 'fs';
import { join } from 'path';
import {
  GROUP_PREFIX, PUBLISH_ONE_BY_ONE, barCards, boardEntries, boxMove, boxMoveWords, byProject, groupDragId, groupKeyOfDrag, matchFiles, takesFiles,
} from '../../../web/src/pages/marketing/boardGroups';
import { OUR_PROJECTS } from '../../../web/src/pages/marketing/contentProjects';

/**
 * The Board's day boxes (owner, 2027-01-02: "All story in box per day and you can upload in 1 time
 * all of them for all projects, make it easy view, and then other categories as well. Now everything
 * comes together, it's not so easy to see"). What must hold:
 *  - in a column, the cards of one category on one day are ONE box, in the company's project order,
 *    where the first of them stood; a card alone on its day and category stays a card;
 *  - a box's files can be picked all at once, each going to the project its name says;
 *  - a box moves in one go, asking once; a publish is left card by card (each needs its links).
 */

const card = (over: Record<string, unknown>) => ({
  id: 'x', title: 'Story', publishDay: '2027-01-03', publishTime: '10:00', category: 'story', categoryName: 'Stories', categoryColor: '#C2185B', categoryInk: '#fff',
  project: null as string | null, status: 'draft', moves: [] as any[], ...over,
});

describe('the boxes', () => {
  it('puts every Story of a day in one box, the projects in the company\'s order, and keeps a lone card a card', () => {
    const list = [
      card({ id: 'post', category: 'post', categoryName: 'Post', project: 'The Cloud' }),
      card({ id: 'lumina', project: 'LUMINA Luxury Pool Villa' }),
      card({ id: 'love', project: 'LOVE IT Wongamat Beach' }),
      card({ id: 'marina', project: 'Marina Golden Bay' }),
      card({ id: 'next-day', project: 'The Cloud', publishDay: '2027-01-04' }),
    ];
    const e = boardEntries(list);
    expect(e.map((x) => (x.kind === 'item' ? x.item.id : `box:${x.group.items.map((i) => i.id).join(',')}`)))
      .toEqual(['post', 'box:love,lumina,marina', 'next-day']);
    const box = e[1].kind === 'group' ? e[1].group : null;
    expect(box).toMatchObject({ day: '2027-01-03', time: '10:00', category: 'story', categoryName: 'Stories', color: '#C2185B' });
  });

  it('boxes the other categories the same way, and says no time when the cards differ', () => {
    const e = boardEntries([
      card({ id: 'a', category: 'post', categoryName: 'Post', publishTime: '09:00' }),
      card({ id: 'b', category: 'post', categoryName: 'Post', publishTime: '18:00' }),
    ]);
    expect(e).toHaveLength(1);
    expect(e[0].kind === 'group' && e[0].group).toMatchObject({ categoryName: 'Post', time: null });
  });

  it('keeps all 11 projects in the plan\'s order, the others after them A to Z', () => {
    const shuffled = [...OUR_PROJECTS].reverse().map((p, i) => ({ project: p, title: `t${i}` }));
    expect(byProject([{ project: 'Zeta', title: 'z' }, ...shuffled, { project: null, title: 'none' }]).map((x) => x.project))
      .toEqual([...OUR_PROJECTS, 'Zeta', null]);
  });

  it('gives a box its own drag id beside the cards\'', () => {
    expect(groupDragId('2027-01-03|story')).toBe(`${GROUP_PREFIX}2027-01-03|story`);
    expect(groupKeyOfDrag(groupDragId('2027-01-03|story'))).toBe('2027-01-03|story');
    expect(groupKeyOfDrag('cm123')).toBeNull();
  });
});

describe('one upload for every project', () => {
  const cards = OUR_PROJECTS.map((p, i) => ({ id: `c${i}`, project: p as string }));
  const idOf = (p: string) => cards.find((c) => c.project === p)!.id;

  it('sends each file to the project its name says', () => {
    expect(matchFiles([
      'LOVE IT_Story_3Jan.jpg', 'lumina-story.png', 'City Garden Tower.jpg', 'CG Tropicana story.mp4', 'the cloud.jpg', 'Olympus.png', 'harmonia 3 jan.jpg', 'Marina.pdf',
    ], cards)).toEqual([
      idOf('LOVE IT Wongamat Beach'), idOf('LUMINA Luxury Pool Villa'), idOf('City Garden Tower'), idOf('City Garden Tropicana'),
      idOf('The Cloud'), idOf('Olympus City Garden'), idOf('Harmonia City Garden'), idOf('Marina Golden Bay'),
    ]);
  });

  it('leaves a name that fits no project, or two equally, for the person to choose', () => {
    expect(matchFiles(['IMG_2041.jpg', 'City Garden.jpg'], cards)).toEqual([null, null]);
  });

  it('adds files only to cards still being made', () => {
    expect(takesFiles({ status: 'draft' })).toBe(true);
    expect(takesFiles({ status: 'waiting_approval' })).toBe(true);
    expect(takesFiles({ status: 'published' })).toBe(false);
    expect(takesFiles({ status: 'cancelled' })).toBe(false);
  });
});

describe('one move for the whole box', () => {
  const to = (status: string, over: Record<string, unknown> = {}) => ({ to: status, missing: null, asks: null, ...over });

  it('moves the cards that may go, asks once, and says which stay and why', () => {
    const m = boxMove([
      card({ id: 'a', moves: [to('copy_ready')] }),
      card({ id: 'b', moves: [to('copy_ready', { late: 2, due: '2027-01-01' })] }),
      card({ id: 'c', moves: [to('copy_ready', { missing: 'Write the copy first' })] }),
    ] as any, 'copy_ready');
    expect(m.go.map((x) => x.id)).toEqual(['a', 'b']);
    expect(m.asks).toEqual({ note: false, confirm: false, late: 2, due: '2027-01-01' });
    expect(m.skipped).toEqual([expect.objectContaining({ why: 'Write the copy first' })]);
    expect(boxMoveWords(2, 3, m.skipped, 0)).toBe('2 of 3 moved · 1 stays: Write the copy first');
  });

  it('leaves publishing to each card, which needs its own links', () => {
    const m = boxMove([card({ id: 'a', status: 'approved', moves: [to('published', { asks: 'url' })] })] as any, 'published');
    expect(m.go).toEqual([]);
    expect(m.skipped[0].why).toBe(PUBLISH_ONE_BY_ONE);
  });

  it('asks for the changes once when they go back, and confirms a move back once', () => {
    expect(boxMove([card({ moves: [to('changes_asked', { asks: 'note' })] })] as any, 'changes_asked').asks.note).toBe(true);
    expect(boxMove([card({ status: 'copy_ready', moves: [to('draft', { asks: 'confirm' })] })] as any, 'draft').asks.confirm).toBe(true);
  });
});

describe('the wiring', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing', ...p), 'utf8');

  it('draws the boxes on the Board, with one upload and one move', () => {
    const board = WEB('ContentBoard.tsx');
    expect(board).toContain('boardEntries(list)');
    expect(board).toContain('<DayBox');
    expect(board).toContain('<BoxUploadDialog');
    const box = WEB('ContentDayBox.tsx');
    expect(box).toContain('Upload for all');
    expect(box).toContain('Move all to…');
    // each file to its own card, through the same route the item window uses
    expect(box).toContain('/attachments/marketing_content/${p.itemId}');
    expect(WEB('ContentPlannerPage.tsx')).toContain('onReload={reload}');
  });
});

describe('a Calendar colour bar opens what it counts', () => {
  // owner, 2027-01-02: "when I click on the color it take me to story page ... it need to take me to its correct place where I press"
  const items = [
    card({ id: 'lumina', project: 'LUMINA Luxury Pool Villa' }),
    card({ id: 'love', project: 'LOVE IT Wongamat Beach' }),
    card({ id: 'gone', project: 'The Cloud', status: 'cancelled' }),
    card({ id: 'post', category: 'post', categoryName: 'Post', project: 'Marina Golden Bay' }),
    card({ id: 'bare', category: '', categoryName: '', project: null }),
    card({ id: 'other-day', publishDay: '2027-01-04' }),
  ];
  const planned = [
    { planId: 'p1', day: '2027-01-03', time: '10:00', title: 'Reel', category: 'reel', section: null },
    { planId: 'p2', day: '2027-01-03', time: '10:00', title: 'Story', category: 'story', section: null },
  ];

  it('gives the pressed colour\'s own cards of that day, in the projects\' order, cancelled left out', () => {
    const r = barCards(items as any, planned, '2027-01-03', 'story');
    expect(r.cards.map((c: any) => c.id)).toEqual(['love', 'lumina']);
    expect(r.plans.map((d) => d.planId)).toEqual(['p2']);
  });

  it('gives a colour of one piece just that piece, and the bar of no category its cards', () => {
    expect(barCards(items as any, planned, '2027-01-03', 'post').cards.map((c: any) => c.id)).toEqual(['post']);
    expect(barCards(items as any, planned, '2027-01-03', 'reel')).toEqual({ cards: [], plans: [planned[0]] });
    expect(barCards(items as any, planned, '2027-01-03', '').cards.map((c: any) => c.id)).toEqual(['bare']);
  });

  it('makes every bar a button that opens its own pieces, one piece straight away', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing', 'ContentPlannerPage.tsx'), 'utf8');
    const daySheet = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing', 'DayPlanSheet.tsx'), 'utf8');
    expect(page).toContain('onBar={(category) => openBar(day, category)}');
    expect(page).toMatch(/cards\.length \+ plans\.length === 1\) \{ if \(cards\.length\) onOpen\(cards\[0\]\.id\); else onPlan\(plans\[0\]\.planId\)/);
    // several: the day's list, on that colour (owner, 2027-01-02: "click individually")
    expect(page).toContain('setSheet({ day, only: category });');
    // the bar's press does not also open the whole day under it
    expect(page).toContain('e.stopPropagation(); onBar(b.category, e.currentTarget);');
    expect(daySheet).toContain('Upload files for all {upload.open}');
  });
});

describe('the item window', () => {
  // owner, 2027-01-02: "more easy view or professional, easy date of creativity plan. With the photo of the front. Saving space and big wording"
  const dialog = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing', 'ContentItemDialog.tsx'), 'utf8');

  it('opens with its photo and the plan\'s dates, each taking the person to its field', () => {
    expect(dialog).toContain('<PlanGlance item={item} f={f} meta={meta} has={has} />');
    expect(dialog.indexOf('<PlanGlance')).toBeLessThan(dialog.indexOf('label="Title"'));
    for (const id of ['ci-copy', 'ci-design', 'ci-publish', 'ci-files']) expect(dialog).toContain(`id="${id}"`);
    expect(dialog).toContain("field: 'ci-copy'");
    expect(dialog).toContain("jumpTo('ci-files')");
  });

  it('puts two fields a row on a phone', () => {
    expect(dialog).toContain("gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }");
    expect(dialog).toMatch(/<Section title="Plan">\s*<Box sx=\{FIELDS\}>/);
  });
});

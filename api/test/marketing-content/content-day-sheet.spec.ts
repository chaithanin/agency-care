import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ROW_FILES, chosenOf, dayChips, dayPlan, daySummary, dayWhen, rowFiles, shownOf, uploadOf,
} from '../../../web/src/pages/marketing/dayPlan';

/**
 * A Calendar day as one clear list (owner, 2027-01-02, a phone screenshot of the Calendar's colour
 * bars "12", "1", "1" and "+1 more"): "i need to be able to click individually and also in the all day
 * view as list clear easy list to see what this day plan of there is and attached file show it visual
 * if there is attached file. So if I press on the all it show me all day plan list clear simple easy
 * if I can I can click on the data and it will open that item."
 *
 * What must hold:
 *  - a day pressed opens its list on All; a colour bar pressed opens it on that colour, so the 12 of
 *    a bar open one by one; a bar of one piece still opens that piece at once;
 *  - the list is by category, each with its colour and how many, in the order of the day's bars;
 *    each piece is one line that opens it, its files drawn (photos first, four places, "+N"), "No
 *    file yet" when there is none; a plan's day whose card is not made yet is a dashed line that
 *    opens its plan; the copy and design due that day come last;
 *  - New content / New repeat plan on that day stay, and "Upload files for all N" on one colour.
 */

const DAY = '2027-01-03';
const cats = new Map([
  ['story', { code: 'story', name: 'Stories', color: '#C2185B', ink: '#FFFFFF' }],
  ['post', { code: 'post', name: 'Post', color: '#1565C0', ink: '#FFFFFF' }],
  ['gmb', { code: 'gmb', name: 'Google My Business', color: '#2E7D32', ink: '#FFFFFF' }],
]);

const file = (id: string, kind: 'image' | 'video' | 'pdf' | 'file', type = kind.toUpperCase()) =>
  ({ id, name: `${id}.${type.toLowerCase()}`, kind, type, size: 1000, by: null, at: '2027-01-01T00:00:00Z' });

const card = (over: Record<string, unknown>) => ({
  id: 'x', title: 'Story', project: null as string | null, category: 'story', categoryName: 'Stories', categoryColor: '#C2185B', categoryInk: '#fff',
  status: 'draft', publishDay: DAY, publishTime: '10:00', late: { copy: false, design: false, publish: false },
  files: 0, attachments: [] as ReturnType<typeof file>[], canvaUrl: null as string | null, planId: null as string | null, ...over,
});

const items = [
  card({ id: 'lumina', project: 'LUMINA Luxury Pool Villa', title: 'Story · LUMINA', files: 1, attachments: [file('l1', 'image')] }),
  card({ id: 'love', project: 'LOVE IT Wongamat Beach', title: 'Story · LOVE IT', late: { copy: true, design: false, publish: false } }),
  card({ id: 'marina', project: 'Marina Golden Bay', title: 'Marina Golden Bay', status: 'published' }),
  card({ id: 'gone', project: 'The Cloud', status: 'cancelled' }),
  card({ id: 'evening', project: 'The Cloud', publishTime: '18:00' }),
  card({ id: 'post', category: 'post', categoryName: 'Post', project: null, title: 'New year offer', publishTime: '09:00' }),
  card({ id: 'other-day', publishDay: '2027-01-04' }),
  card({ id: 'due-copy', category: 'gmb', categoryName: 'Google My Business', title: 'GMB week 2', publishDay: '2027-01-08', status: 'draft' }),
  card({ id: 'due-late', category: 'post', categoryName: 'Post', project: 'City Garden Tower', title: 'Tower banner', publishDay: '2027-01-06', status: 'copy_ready' }),
];
const planned = [
  { planId: 'p-story', day: DAY, time: '10:00', title: 'Story · Grand Florida', category: 'story', section: null },
  { planId: 'p-reel', day: DAY, time: '12:00', title: 'Reel', category: 'gmb', section: null },
  { planId: 'p-later', day: '2027-01-04', time: '10:00', title: 'Story', category: 'story', section: null },
];
const due = [
  { itemId: 'due-copy', kind: 'copy', date: DAY, late: false },
  { itemId: 'due-late', kind: 'design', date: DAY, late: true },
  { itemId: 'lumina', kind: 'publish', date: DAY, late: false }, // not a due day: what goes out is in its category
  { itemId: 'post', kind: 'copy', date: '2027-01-02', late: false }, // another day
];

describe('the day\'s list', () => {
  const plan = dayPlan(items as any, planned, due, DAY, cats);

  it('is by category, the most first as the bars are, each with its colour, name and how many; cancelled and other days left out', () => {
    expect(plan.sections.map((s) => [s.category, s.name, s.color, s.n])).toEqual([
      ['story', 'Stories', '#C2185B', 5],
      ['gmb', 'Google My Business', '#2E7D32', 1],
      ['post', 'Post', '#1565C0', 1],
    ]);
    expect(plan.total).toBe(7);
  });

  it('puts a category\'s cards by time, then in the company\'s project order, then the plans\' days not made yet', () => {
    const story = plan.sections[0];
    expect(story.rows.map((r) => (r.kind === 'item' ? r.item.id : `plan:${r.planId}`))).toEqual(['love', 'lumina', 'marina', 'evening', 'plan:p-story']);
  });

  it('heads each line with its project in bold, its title under it when different, its stage, time and late', () => {
    const rows = plan.sections[0].rows;
    expect(rows[0]).toMatchObject({ kind: 'item', head: 'LOVE IT Wongamat Beach', title: 'Story · LOVE IT', status: 'draft', time: '10:00', late: true });
    // the title is not said twice
    expect(rows[2]).toMatchObject({ head: 'Marina Golden Bay', title: null, status: 'published', late: false });
    // no project: the title is the head
    expect(plan.sections[2].rows[0]).toMatchObject({ head: 'New year offer', title: null, time: '09:00' });
  });

  it('makes a plan\'s day whose card is not made yet its own line, opening its plan', () => {
    const last = plan.sections[0].rows[4];
    expect(last).toEqual({ kind: 'planned', key: 'x:p-story:0', planId: 'p-story', head: 'Story · Grand Florida', time: '10:00' });
    // a colour with only a plan's day is a section of its own
    expect(plan.sections[1].rows).toEqual([{ kind: 'planned', key: 'x:p-reel:0', planId: 'p-reel', head: 'Reel', time: '12:00' }]);
  });

  it('ends with the copy and design due that day, the late first, each with the day it goes out', () => {
    expect(plan.due.map((d) => [d.item.id, d.what, d.late, d.goesOut, d.category])).toEqual([
      ['due-late', 'design', true, '2027-01-06', 'post'],
      ['due-copy', 'copy', false, '2027-01-08', 'gmb'],
    ]);
    expect(plan.due[0]).toMatchObject({ head: 'City Garden Tower', title: 'Tower banner', color: '#1565C0' });
  });

  it('draws each colour as the day\'s bar does, so a chip is the colour of the bar pressed: grey "No category" for none', () => {
    const p = dayPlan([
      card({ id: 'bare', category: '', categoryName: '' }),
      // a category the planner does not list: grey as its bar, named as the card says
      card({ id: 'new', category: 'tiktok', categoryName: 'TikTok', categoryColor: '#000000' }),
      // the planner's colour, not a card's own
      card({ id: 'own', category: 'post', categoryName: 'Post', categoryColor: '#000000' }),
    ] as any, [], [], DAY, cats);
    expect(p.sections.map((s) => [s.category, s.name, s.color])).toEqual([['', 'No category', '#9E9E9E'], ['post', 'Post', '#1565C0'], ['tiktok', 'TikTok', '#9E9E9E']]);
  });

  it('an empty day has nothing, and says so', () => {
    const p = dayPlan([], [], [], DAY, cats);
    expect(p).toEqual({ day: DAY, total: 0, sections: [], due: [] });
    expect(daySummary(p)).toBe('Nothing planned');
    expect(daySummary(plan)).toBe('7 pieces go out · 2 copy or design due');
    expect(daySummary(shownOf(plan, 'post'))).toBe('1 piece goes out · 1 copy or design due');
  });
});

describe('All, or one colour', () => {
  const plan = dayPlan(items as any, planned, due, DAY, cats);

  it('has All with every piece, then one chip a colour with its count, in its colour', () => {
    expect(dayChips(plan)).toEqual([
      { key: null, label: 'All', n: 7, color: null, ink: null },
      { key: 'story', label: 'Stories', n: 5, color: '#C2185B', ink: '#FFFFFF' },
      { key: 'gmb', label: 'Google My Business', n: 1, color: '#2E7D32', ink: '#FFFFFF' },
      { key: 'post', label: 'Post', n: 1, color: '#1565C0', ink: '#FFFFFF' },
    ]);
  });

  it('All shows every section and every due line; a colour shows its own alone', () => {
    expect(shownOf(plan, null).sections).toHaveLength(3);
    expect(shownOf(plan, null).due).toHaveLength(2);
    const story = shownOf(plan, 'story');
    expect(story.sections.map((s) => s.category)).toEqual(['story']);
    expect(story.due).toEqual([]);
    expect(shownOf(plan, 'post').due.map((d) => d.item.id)).toEqual(['due-late']);
  });

  it('a colour gone from the day falls back to All; the cards of no category are a colour of their own', () => {
    expect(chosenOf(plan, 'reel')).toBeNull();
    expect(chosenOf(plan, undefined)).toBeNull();
    expect(chosenOf(plan, 'story')).toBe('story');
    const p = dayPlan([card({ id: 'bare', category: '' }), card({ id: 'b2', category: '' })] as any, [], [], DAY, cats);
    expect(chosenOf(p, '')).toBe('');
    expect(shownOf(p, '').sections[0].n).toBe(2);
  });

  it('one colour uploads for all its cards that still take files (not published, not cancelled)', () => {
    const u = uploadOf(shownOf(plan, 'story').sections[0]);
    expect(u.cards.map((c) => c.id)).toEqual(['love', 'lumina', 'marina', 'evening']);
    expect(u.open).toBe(3);
    // a colour of only a plan's day has nothing to upload to
    expect(uploadOf(shownOf(plan, 'gmb').sections[0])).toEqual({ cards: [], open: 0 });
    expect(uploadOf(undefined)).toEqual({ cards: [], open: 0 });
  });
});

describe('a line\'s files, drawn', () => {
  it('draws the photos first, then the videos and PDFs as tiles, in four places, and "+N" for the rest', () => {
    const f = rowFiles({ files: 7, canvaUrl: null, attachments: [file('v', 'video', 'MP4'), file('a', 'image'), file('p', 'pdf'), file('b', 'image'), file('c', 'image'), file('z', 'file', 'ZIP'), file('d', 'image')] });
    expect(ROW_FILES).toBe(4);
    expect(f.tiles.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(f).toMatchObject({ more: 3, count: 7, canva: false, none: false });
    const mixed = rowFiles({ files: 3, canvaUrl: null, attachments: [file('p', 'pdf'), file('a', 'image'), file('v', 'video')] });
    expect(mixed.tiles.map((x) => [x.id, x.kind])).toEqual([['a', 'image'], ['p', 'pdf'], ['v', 'video']]);
    expect(mixed.more).toBe(0);
  });

  it('says "No file yet" when there is none, and shows the Canva mark for a Canva design with no upload', () => {
    expect(rowFiles({ files: 0, canvaUrl: null, attachments: [] })).toEqual({ tiles: [], more: 0, count: 0, canva: false, none: true });
    expect(rowFiles({ files: 0, canvaUrl: 'https://www.canva.com/design/x', attachments: [] })).toMatchObject({ canva: true, none: false });
    // a Canva link beside uploads: the uploads are what is drawn
    expect(rowFiles({ files: 1, canvaUrl: 'https://www.canva.com/design/x', attachments: [file('a', 'image')] })).toMatchObject({ canva: false, none: false, count: 1 });
  });

  it('an older server sends only how many: they are counted, not drawn, never "No file yet"', () => {
    expect(rowFiles({ files: 3, canvaUrl: null })).toEqual({ tiles: [], more: 3, count: 3, canva: false, none: false });
  });
});

describe('the day\'s words', () => {
  it('says Today, or a day gone by', () => {
    expect(dayWhen('2027-01-02', '2027-01-02')).toBe('Today');
    expect(dayWhen('2027-01-01', '2027-01-02')).toBe('A day gone by');
    expect(dayWhen('2027-01-03', '2027-01-02')).toBeNull();
  });
});

describe('on the page, read as source', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const page = WEB('pages', 'marketing', 'ContentPlannerPage.tsx');
  const sheet = WEB('pages', 'marketing', 'DayPlanSheet.tsx');
  const calendarView = page.slice(page.indexOf('function CalendarView('), page.indexOf('function PlansView('));

  it('a day pressed opens its list on All; a colour bar pressed opens it on that colour; a bar of one piece opens it at once', () => {
    expect(calendarView).toContain('onDayClick={(day) => setSheet({ day })}');
    expect(calendarView).toContain('onBar={(category) => openBar(day, category)}');
    expect(calendarView).toMatch(/cards\.length \+ plans\.length === 1\) \{ if \(cards\.length\) onOpen\(cards\[0\]\.id\); else onPlan\(plans\[0\]\.planId\); return; \}\s*\/\/[^\n]*\n\s*setSheet\(\{ day, only: category \}\);/);
  });

  it('is a step: Back closes it, and Back from an item opened out of it finds it open', () => {
    expect(calendarView).toContain("usePageState<{ day: string; only?: string } | null>('content.day', null, { step: true })");
    expect(calendarView).toContain('onClose={() => setSheet(null)}');
    // choosing a chip stays on its step; only small JSON is kept (the day and the colour)
    expect(calendarView).toContain('onOnly={(only) => setSheet(only == null ? { day: sheet.day } : { day: sheet.day, only })}');
  });

  it('the two small menus are gone from the Calendar', () => {
    expect(calendarView).not.toContain('dayMenu');
    expect(calendarView).not.toContain('barMenu');
    expect(calendarView).not.toContain("'Everything on this day'");
    // the month's figures keep their small menu
    expect(calendarView.match(/<AddWorkMenu /g)).toHaveLength(1);
    expect(calendarView).toContain('<AddWorkMenu open anchorEl={monthOpen.el}');
  });

  it('keeps New content and New repeat plan on that day, the plan never on a day gone by, and the upload for all', () => {
    expect(calendarView).toContain('onNewItem={() => onNewItem({ publishAt: `${sheet.day}T10:00` })} onNewPlan={() => onNewPlan(planSeedOfDay(sheet.day))} onUpload={setUploadFor}');
    expect(calendarView).toContain('{uploadFor && <BoxUploadDialog group={uploadFor} phone={phone} onClose={() => setUploadFor(null)} onDone={onReload} />}');
    expect(sheet).toContain('>New content on this day</Button>');
    expect(sheet).toContain('onClick={onNewPlan} disabled={past}');
    expect(sheet).toContain("export const REPEAT_FROM_TODAY = 'A repeat plan starts today or later';");
    expect(sheet).toContain('{past && <Typography');
    expect(sheet).toContain('{upload && upload.open > 0 && (');
    expect(sheet).toContain('Upload files for all {upload.open}');
    expect(sheet).toContain('const upload = chosen != null ? uploadOf(shown.sections[0]) : null;');
  });

  it('each line opens what it is: an item its item, a plan\'s day its plan, a due line its item', () => {
    expect(sheet).toContain('onClick={() => onOpen(it.id)}');
    expect(sheet).toContain('onClick={() => onPlan(row.planId)}');
    expect(sheet).toContain('onClick={() => onOpen(row.item.id)}');
    // one big place to press, the whole line
    expect(sheet).toContain('<ButtonBase component="div" onClick={onClick} aria-label={label}');
  });

  it('draws the files as pictures: each photo with the private Picture, a tile for a video or PDF, "+N", "No file yet"', () => {
    expect(sheet).toContain("import { KIND_ICON, Picture } from './ContentFiles';");
    expect(sheet).toContain('<Picture id={x.id} alt={x.name} />');
    expect(sheet).toContain('{KIND_ICON[x.kind]}');
    expect(sheet).toContain("f.kind === 'video' ? 'Video' : f.kind === 'pdf' ? 'PDF'");
    expect(sheet).toContain('`+${f.more}`');
    expect(sheet).toContain('>No file yet</Typography>');
  });

  it('is full screen on a phone and a large window on a larger screen, with nothing running off the side', () => {
    expect(sheet).toContain("useMediaQuery(theme.breakpoints.down('sm'))");
    expect(sheet).toContain('fullScreen={full} fullWidth maxWidth="md" scroll="paper" aria-labelledby="content-day-title"');
    expect(sheet).toContain('WebkitLineClamp: 2');
    // the chips and the files wrap, they never scroll sideways
    expect(sheet).toContain('useFlexGap flexWrap="wrap" role="group" aria-label="Show"');
    expect(sheet).not.toMatch(/overflowX:\s*'auto'/);
  });

  it('the chips are pressed-state buttons: All first, each colour in its own colour', () => {
    expect(sheet).toContain('onClick={() => onOnly(null)} aria-pressed={on}');
    expect(sheet).toContain('onClick={() => onOnly(key)} aria-pressed={on}');
    expect(sheet).toContain("...common, border: '2px solid', borderColor: color,");
  });
});

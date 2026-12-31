import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * "Everywhere an employee's name appears, put their photo in too" (owner, 2026-11-18).
 *
 * About 160 places in 75 files were changed to draw a name through `StaffName` (face + name). This
 * keeps it that way: a new screen that prints a staff name as bare text is counted, and the count
 * may only go down.
 *
 * The count is a heuristic - JSX that prints `{x.employee.name}`, `{sale?.name}` and the like as
 * text - and the ones it still finds each sit beside a face already (a chat bubble's avatar, a
 * profile card, a chip whose avatar shows the face). They are listed so a reader can check.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

const BARE = />\s*\{[^{}]*\b(assignedTo|employee|emp|sale|seller|closer|createdBy|requestedBy|requester|approver|approvedBy|author|sender|assignee|staff)\??\.name\b[^{}]*\}/;
const NOT_A_RENDER = /MenuItem|<option|label=|title=|placeholder|aria-|initialsOf\(/;

function bareSites(): string[] {
  const out: string[] = [];
  for (const f of tsxFiles(WEB)) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (BARE.test(line) && !NOT_A_RENDER.test(line)) out.push(`${relative(WEB, f).replace(/\\/g, '/')}:${i + 1}`);
    });
  }
  return out;
}

/** Lower this when you put a face on one of them. Never raise it. */
const CEILING = 8;

describe('staff names carry a face', () => {
  it(`no more than ${CEILING} bare staff-name renders, each already beside a face`, () => {
    const sites = bareSites();
    // printed so a failure says WHERE, not just how many
    if (sites.length > CEILING) console.log(sites.join('\n'));
    expect(sites.length).toBeLessThanOrEqual(CEILING);
  });

  it('the heuristic still finds what it is for (control: a bare render is caught, a picker is not)', () => {
    expect(BARE.test('<TableCell>{a.sale?.name ?? \'-\'}</TableCell>')).toBe(true);
    expect(BARE.test('<Typography>{r.employee.name}</Typography>')).toBe(true);
    expect(NOT_A_RENDER.test('<MenuItem value={e.id}>{e.employee.name}</MenuItem>')).toBe(true);
    expect(BARE.test('<StaffName name={r.employee.name} employeeId={r.employee.id} />')).toBe(false);
  });

  it('the shared component is what the screens use', () => {
    const users = tsxFiles(WEB).filter((f) => /components\/StaffName'|from '\.\.?\/StaffName'/.test(readFileSync(f, 'utf8')));
    // 55 on 2026-11-18; 133 after the sweep of 2026-12-26
    expect(users.length).toBeGreaterThanOrEqual(133);
  });

  it('the Tasks list shows the assignee\'s face right before their name', () => {
    const page = readFileSync(join(WEB, 'pages', 'TasksPage.tsx'), 'utf8');
    expect(page).toContain("{t('tk.assignTo')}: <StaffName inline variant=\"caption\" size={20} name={tk.assignedTo?.name} employeeId={tk.assignedTo?.id} />");
  });

  it('a face never leaks its initials into a table export', () => {
    const exp = readFileSync(join(WEB, 'utils', 'pageExport.ts'), 'utf8');
    expect(exp).toContain("export const EXPORT_SKIP = '.pdf-only, .MuiAvatar-root';");
  });
});

// ─── 2026-12-26: the wider net ───────────────────────────────────────────────────────────────────

/*
 * "every time when there is seller name there will also be his profile picture. So we can recognise
 * it" (owner, 2026-12-26, on the Management Dashboard records: the Salesperson column was bare text).
 *
 * The check above only knew `{x.employee.name}`-shaped names, so screens that print `{u.saleName}`,
 * `{r.sellers.join(', ')}`, `render: (r) => r.seller` or a Chip `label={`Seller: ${s.name}`}` slipped
 * past it. This one knows those shapes too. The rule for new work: .claude/skills/staff-photos/SKILL.md.
 *
 * What it still finds, as of 2026-12-26 (21):
 * - beside that person's face already: ActivityDetailDialog (a dense face just before), FeedDetailDialog,
 *   RecordChat and ChatPage x2 (the author's avatar), Layout, HomePage and ProfilePage (your own avatar),
 *   SellerCard and EmployeeFilePage x2 (the card's photo), PrDetailPage (the list avatar), ModernDashboard
 *   (a demo with avatars), OneReportTab (the name as typed in Mango; the next cell shows our person's
 *   face), StaffCalendarPage (a holiday's name; the staff branch has the face);
 * - not our staff: DistributionTab "Received by (agency)", the materials PortalApp's agency account,
 *   AgenciesPage "Manager:" (the agency's own manager), AppointmentPage's report columns (an export);
 * - not a name: SchedulingPage `t.closer` (a count).
 */
const WHO = '(?:seller|sale|sales|closer|employee|emp|assignee|assignedTo|createdBy|requestedBy|requester|approver|approvedBy|author|sender|staff|leader|manager|member|receiver|user|salesperson|person|by)';
// `.askedBy` and its kind hold the person's name itself (the Team Requests list printed it bare until 2026-12-28)
const NAME_FIELD = `(?:\\b${WHO}\\??\\.name\\b|\\b${WHO}Names?\\b|\\b(?:sellers|saleNames|sellerNames|salespeople|people)\\??\\.join\\b|\\.(?:seller|closer|salesperson|receivedBy|assignee|askedBy|handledBy|answeredBy|sentBy|doneBy|addedBy)\\b(?![.\\w(]))`;
const AS_TEXT = new RegExp(`(?<!=)>\\s*\\{[^{}]*${NAME_FIELD}[^{}]*\\}`);
const AS_CHIP = new RegExp(`<Chip\\b(?![^>]*avatar=)[^>]*label=\\{[^}]*${NAME_FIELD}`);
const AS_COLUMN = new RegExp(`(?:render|get|cell)\\s*:\\s*\\([^)]*\\)\\s*=>\\s*[^,}]*${NAME_FIELD}`);
const NOT_DRAWN = /MenuItem|<option|placeholder|aria-|title=|StaffName|StaffNames|PersonChip|<Avatar|initialsOf\(|ownerName|InputLabel|t\('c\.seller'\)/;

const nameShape = (line: string) => (AS_TEXT.test(line) || AS_CHIP.test(line) || AS_COLUMN.test(line)) && !NOT_DRAWN.test(line);

/** A Chip written over several lines carries its face in `avatar=` below the label: read to its end. */
function chipHasFace(lines: string[], i: number): boolean {
  let tag = '';
  for (let j = i; j < Math.min(lines.length, i + 5); j++) { tag += ` ${lines[j]}`; if (/\/>|<\/Chip>/.test(lines[j])) break; }
  return /avatar=/.test(tag);
}

function widerSites(): string[] {
  const out: string[] = [];
  for (const f of tsxFiles(WEB)) {
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (nameShape(line) && !(AS_CHIP.test(line) && chipHasFace(lines, i))) out.push(`${relative(WEB, f).replace(/\\/g, '/')}:${i + 1}`);
    });
  }
  return out;
}

/** Lower this when you put a face on one of them. Never raise it. */
const WIDER_CEILING = 21;

const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');

describe('every staff name carries a face (the wider net, 2026-12-26)', () => {
  it(`no more than ${WIDER_CEILING} staff names printed as text, each beside a face already or not our staff`, () => {
    const sites = widerSites();
    if (sites.length > WIDER_CEILING) console.log(sites.join('\n'));
    expect(sites.length).toBeLessThanOrEqual(WIDER_CEILING);
  });

  it('control: it catches the shapes that slipped past, and not a face, a picker or an arrow function', () => {
    for (const bare of [
      "<TableCell>{u.saleName || '—'}</TableCell>",
      "<Typography variant=\"caption\">{r.sellers.join(', ') || '—'}</Typography>",
      "{ label: 'Seller', render: (r) => r.seller },",
      "<TableCell align=\"right\">{t.closer}</TableCell>",
      "{detail.sale && <Chip label={`Sales: ${detail.sale.name}`} size=\"small\" />}",
      "<TableCell>{fu.assigneeName ?? '—'}</TableCell>",
      "<TableCell>{r.askedBy ?? '—'}</TableCell>",
    ]) expect([bare, nameShape(bare)]).toEqual([bare, true]);
    for (const drawn of [
      "<StaffName name={u.saleName} />",
      "<Chip avatar={<Avatar src={url} />} label={`Sales: ${detail.sale.name}`} />",
      "<MenuItem value={s.id}>{s.sellerName}</MenuItem>",
      "useOnChange(() => { if (seller && !opts.some((s) => s.id === seller)) setSeller(''); }, [team]);",
      "<Avatar>{initialsOf(h.employee.name)}</Avatar>",
      "<TableCell><StaffName name={r.askedBy} employeeId={r.askedByEmployeeId} size={22} /></TableCell>",
    ]) expect([drawn, nameShape(drawn)]).toEqual([drawn, false]);
    // a Chip over several lines: its avatar below the label counts, a Chip without one does not
    const withFace = ['<Chip label={`Sales: ${detail.sale.name}`} size="small"', '  avatar={<Avatar src={url} />} />'];
    const without = ['<Chip label={`Sales: ${detail.sale.name}`} size="small"', '  variant="outlined" />', '<Avatar />'];
    expect(chipHasFace(withFace, 0)).toBe(true);
    expect(chipHasFace(without, 0)).toBe(false);
  });

  it('the Management Dashboard records draw their people columns with faces (the screenshot of 2026-12-26)', () => {
    const { COLUMNS } = require('../../src/intelligence/intelligence.rows');
    const people = new Set(['seller', 'closer', 'receivedBy', 'assignee', 'sellers']);
    const cols = (Object.values(COLUMNS) as { key: string; kind: string }[][]).flat();
    const ofPeople = cols.filter((c) => people.has(c.key));
    expect(ofPeople.length).toBeGreaterThanOrEqual(14);
    for (const c of ofPeople) expect([c.key, c.kind]).toEqual([c.key, 'person']);
    // nothing else is called a person: a date or a figure never gets a face
    expect(cols.filter((c) => c.kind === 'person').every((c) => people.has(c.key))).toBe(true);
    const records = read('components', 'intelligence', 'IntelRecords.tsx');
    expect(records).toContain("if (c.kind === 'person' && peopleOf(v).length) return <StaffNames people={peopleOf(v)} size={22} />;");
  });

  it('Team Requests puts a face on who asked and on each person it went to (owner, 2026-12-28)', () => {
    const list = read('components', 'agency', 'TeamRequestsList.tsx');
    expect(list).toContain('<StaffName name={r.askedBy} employeeId={r.askedByEmployeeId} size={22} />');
    expect(list).toContain('avatar={<Avatar alt="" src={staffPhotoFor(photos, { employeeId: face.employeeId, name: face.name }) || undefined}>{initialsOf(face.name)}</Avatar>}');
    expect(list).not.toMatch(/\{r\.askedBy \?\? '—'\}/);
  });

  it('a person cell is split into its people, each found by name', () => {
    const { peopleOf } = require('../../../web/src/components/intelligence/intelModel');
    expect(peopleOf('Phak')).toEqual([{ name: 'Phak' }]);
    expect(peopleOf('Phak, Bee Test')).toEqual([{ name: 'Phak' }, { name: 'Bee Test' }]);
    expect(peopleOf(null)).toEqual([]);
    expect(peopleOf('')).toEqual([]);
  });

  it('the seller bars, salesperson charts and the charts\' hover lists carry the faces', () => {
    const act = read('components', 'intelligence', 'sectionsActivity.tsx');
    const biz = read('components', 'intelligence', 'sectionsBusiness.tsx');
    expect(act.match(/<RankBars people rows=\{[cv]\.bySeller\}/g)).toHaveLength(3);
    expect(biz).toContain('<RankBars people rows={data.sales.bySeller}');
    expect(biz).toContain('<Columns people label="Salesperson activity"');
    expect(biz).toContain('<Columns people label="Salesperson results"');
    expect(biz).toContain("people={by === 'seller'}");
    expect(read('components', 'intelligence', 'IntelBlocks.tsx')).toContain('<StaffName name={b.label} employeeId={b.key} size={22} bold />');
    const charts = read('components', 'intelligence', 'IntelCharts.tsx');
    expect(charts).toContain("tick={people ? face('bottom') : axis}");
    // the face cuts its name to its own room itself since 2026-12-30 (chart-name-labels.spec.ts)
    expect(charts).toContain("tick={people ? face('left') : (t) => <NameTick {...t}");
    expect(read('components', 'agency', 'AgencyActivityCharts.tsx')).toContain('<PartList title="Sellers" parts={b.sellers} money={!!info.money} people />');
    expect(read('components', 'intelligence', 'IntelFilterPanel.tsx')).toContain('<StaffName name={s.name} employeeId={s.id} size={22} />');
  });

  it('a chart label draws the photo, or the initials - never a broken image', () => {
    const tick = read('components', 'FaceTick.tsx');
    expect(tick).toContain('{url\n        ? <image href={url}');
    expect(tick).toContain('{initialsOf(name)}</text>}');
    expect(tick).toContain('<title>{name}</title>');
  });

  it('the rule for new work is written down where Claude finds it', () => {
    const skill = readFileSync(join(__dirname, '..', '..', '..', '.claude', 'skills', 'staff-photos', 'SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: staff-photos\ndescription: .*staff member's name/m);
    expect(skill).toContain('every time when there is seller name there will also be his profile picture');
    expect(skill).toContain('staff-faces-everywhere.spec.ts');
  });
});

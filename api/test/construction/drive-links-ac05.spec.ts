import { readFileSync } from 'fs';
import { join } from 'path';
import {
  checkLink, checkLinks, driveIdOf, groupByMonth, linkError, monthKey,
} from '../../src/construction/drive-link.rules';

/**
 * AC-05 - Google Drive links on construction updates, and the monthly history (2026-10-13).
 *
 * Acceptance: "A user can open a project and review its monthly construction photo history. Adding
 * a new month's record does not overwrite earlier records. Each record identifies the relevant
 * month and retains its Drive link and progress notes."
 *
 * ── What existed ─────────────────────────────────────────────────────────────
 *
 * The whole module: `ConstructionSchedule` per project, `ConstructionRound` per due date with a
 * pending -> submitted -> under_review -> approved lifecycle, and `ConstructionRoundItem` with
 * `content`, `progressPct` and `photos` as `[{ url, name }]`. Rounds are separate rows, so
 * "adding a new month's record does not overwrite earlier records" was already true.
 *
 * ── What did not ─────────────────────────────────────────────────────────────
 *
 * 1. `addItem` accepted `photos` and the WEB WRAPPER never sent them, so nothing in the product
 *    could put a Drive link on a construction update. The server half had no caller.
 * 2. Nothing checked a link. This family of requirements is explicit: "the system does not
 *    silently display a broken link as valid."
 * 3. There was no way to read a project's updates grouped by month.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('reading a Drive link', () => {
  it('a shared file', () => {
    const out = driveIdOf('https://drive.google.com/file/d/1AbC_de-FGH/view?usp=sharing');
    expect(out).toEqual({ id: '1AbC_de-FGH', kind: 'drive_file' });
  });

  it('a shared folder', () => {
    expect(driveIdOf('https://drive.google.com/drive/folders/1XyZ_folder')).toEqual({ id: '1XyZ_folder', kind: 'drive_folder' });
  });

  it('the old open and direct-download forms', () => {
    expect(driveIdOf('https://drive.google.com/open?id=1Abc').id).toBe('1Abc');
    expect(driveIdOf('https://drive.google.com/uc?id=1Abc').id).toBe('1Abc');
  });

  it('a Docs link', () => {
    expect(driveIdOf('https://docs.google.com/spreadsheets/d/1Sheet/edit').id).toBe('1Sheet');
  });

  it('a non-Drive URL is a link, not a Drive link', () => {
    expect(driveIdOf('https://example.com/photos')).toEqual({ id: null, kind: 'link' });
  });

  it('not a URL at all', () => {
    expect(driveIdOf('photos from site')).toEqual({ id: null, kind: 'unusable' });
  });
});

describe('a link that cannot be used is never presented as valid', () => {
  it('a Drive address with no file or folder in it is flagged', () => {
    // Pasting the Drive home page, or a truncated paste. It LOOKS like a Drive link.
    const l = checkLink({ url: 'https://drive.google.com/drive/my-drive' });
    expect(l.usable).toBe(false);
    expect(l.kind).toBe('drive_other');
    expect(l.problem).toContain('no file or folder in it');
  });

  it('text that is not a web address is flagged, and KEPT', () => {
    // Deleting what somebody typed is worse than showing it as unusable - they can still see what
    // they meant and fix it.
    const l = checkLink({ url: 'site photos, ask Khun A' });
    expect(l.usable).toBe(false);
    expect(l.url).toBe('site photos, ask Khun A');
    expect(l.problem).toContain('not a web address');
  });

  it('a javascript: or data: URL is refused, even though it parses', () => {
    for (const u of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd']) {
      const l = checkLink({ url: u });
      expect(l.usable).toBe(false);
      expect(l.kind).toBe('unusable');
    }
  });

  it('a blank entry says so', () => {
    expect(checkLink({ url: '   ' }).problem).toBe('No link was given');
    expect(checkLink({}).usable).toBe(false);
  });

  it('a plain https link IS usable - not everything has to be Drive', () => {
    const l = checkLink({ url: 'https://example.com/album', name: 'Dropbox album' });
    expect(l.usable).toBe(true);
    expect(l.kind).toBe('link');
    expect(l.name).toBe('Dropbox album');
  });

  it('a good Drive link carries its id, for spotting the same folder twice', () => {
    expect(checkLink({ url: 'https://drive.google.com/drive/folders/1XyZ' }).driveId).toBe('1XyZ');
  });

  it('a blank name is no name, not an empty string', () => {
    expect(checkLink({ url: 'https://example.com', name: '  ' }).name).toBeNull();
  });

  it('a non-array of links is no links rather than a crash', () => {
    expect(checkLinks(null)).toEqual([]);
    expect(checkLinks('https://x' as never)).toEqual([]);
  });
});

describe('the refusal names every bad entry', () => {
  it('so one save fixes them all', () => {
    const msg = linkError(checkLinks([
      { url: 'https://drive.google.com/file/d/1Ok/view' },
      { url: 'nope' },
      { url: 'https://drive.google.com/drive/my-drive' },
    ]));
    expect(msg).toContain('2 link(s) cannot be used');
    expect(msg).toContain('nope');
  });

  it('a long list is summarised', () => {
    const msg = linkError(checkLinks([{ url: 'a' }, { url: 'b' }, { url: 'c' }, { url: 'd' }, { url: 'e' }]));
    expect(msg).toContain('and 2 more');
  });

  it('all good means no error', () => {
    expect(linkError(checkLinks([{ url: 'https://drive.google.com/file/d/1Ok/view' }]))).toBeNull();
    expect(linkError([])).toBeNull();
  });
});

describe('the monthly history', () => {
  const round = (id: string, dueDate: string, items: { id: string; content: string; progressPct: number; photos: unknown }[] = []) =>
    ({ id, dueDate, reviewStatus: 'approved', submittedAt: null, note: null, items });

  it('rounds are grouped by the month they were due', () => {
    const months = groupByMonth([round('r1', '2026-10-15'), round('r2', '2026-09-15')]);
    expect(months.map((m) => m.month)).toEqual(['2026-10', '2026-09']);
  });

  it('newest month first, newest round first inside it', () => {
    const months = groupByMonth([round('r1', '2026-10-01'), round('r2', '2026-10-20')]);
    expect(months[0].rounds.map((r) => r.id)).toEqual(['r2', 'r1']);
  });

  it('every round keeps its own row - nothing is merged or replaced', () => {
    // This is "adding a new month's record does not overwrite earlier records", on the read side.
    const months = groupByMonth([round('r1', '2026-10-01'), round('r2', '2026-10-20')]);
    expect(months[0].rounds.length).toBe(2);
  });

  it('a round whose date cannot be read is kept under "unknown", last', () => {
    // It is still a record of work. Dropping it silently is the failure this requirement is about.
    const months = groupByMonth([round('r1', 'not-a-date'), round('r2', '2026-10-01')]);
    expect(months.map((m) => m.month)).toEqual(['2026-10', 'unknown']);
  });

  it('links are checked as the history is read, so old bad links show as bad', () => {
    // A link stored before the check existed is still unusable; the page must not offer it as if
    // it worked.
    const months = groupByMonth([round('r1', '2026-10-01', [
      { id: 'i1', content: 'Floor 5 poured', progressPct: 40, photos: [{ url: 'https://drive.google.com/file/d/1Ok/view' }, { url: 'nope' }] },
    ])]);
    expect(months[0].links).toBe(2);
    expect(months[0].unusableLinks).toBe(1);
    expect(months[0].rounds[0].updates[0].links[0].usable).toBe(true);
    expect(months[0].rounds[0].updates[0].links[1].usable).toBe(false);
  });

  it('the progress notes are carried', () => {
    const months = groupByMonth([round('r1', '2026-10-01', [
      { id: 'i1', content: 'Floor 5 poured', progressPct: 40, photos: [] },
    ])]);
    expect(months[0].rounds[0].updates[0].content).toBe('Floor 5 poured');
    expect(months[0].rounds[0].updates[0].progressPct).toBe(40);
  });

  it("a round's progress is the highest its updates reported", () => {
    const months = groupByMonth([round('r1', '2026-10-01', [
      { id: 'i1', content: 'a', progressPct: 20, photos: [] },
      { id: 'i2', content: 'b', progressPct: 55, photos: [] },
    ])]);
    expect(months[0].rounds[0].progressPct).toBe(55);
  });

  it('a round with no updates has no progress rather than a misleading 0%', () => {
    expect(groupByMonth([round('r1', '2026-10-01')])[0].rounds[0].progressPct).toBeNull();
  });

  it('photos that are not an array are no links rather than a crash', () => {
    const months = groupByMonth([round('r1', '2026-10-01', [
      { id: 'i1', content: 'a', progressPct: 0, photos: 'oops' },
    ])]);
    expect(months[0].links).toBe(0);
  });

  it('no rounds is an empty history', () => {
    expect(groupByMonth([])).toEqual([]);
  });

  it('monthKey handles a Date and a bad value', () => {
    expect(monthKey(new Date('2026-10-15T00:00:00Z'))).toBe('2026-10');
    expect(monthKey('rubbish')).toBe('');
  });
});

describe('the server refuses a bad link on the way in', () => {
  const svc = SRC('construction', 'construction.service.ts');

  it('addItem checks before it writes', () => {
    expect(svc).toContain('const checked = checkLinks(dto.photos);');
    expect(svc).toContain('if (problem) throw new BadRequestException(problem);');
  });

  it('the history reads every schedule of the project, not just one', () => {
    // A project can have more than one schedule over its life, and the history is about the project.
    expect(svc).toContain('where: { project: name },');
    expect(svc).toContain('where: { scheduleId: { in: schedules.map((x) => x.id) } },');
  });

  it('a project with no schedule answers empty rather than throwing', () => {
    expect(svc).toContain('if (!schedules.length) {');
  });

  it('unusable links are counted in the totals, deliberately', () => {
    expect(svc).toContain('unusableLinks: months.reduce((n, m) => n + m.unusableLinks, 0),');
  });

  it('the route exists', () => {
    expect(SRC('construction', 'construction.controller.ts')).toContain("@Get('projects/:project/history')");
  });
});

describe('the page can finally send a link', () => {
  const api = WEB('api', 'construction.ts');
  const ui = WEB('pages', 'ConstructionPage.tsx');

  it('the wrapper carries photos - it did not before', () => {
    // The server accepted them all along and nothing could send any.
    expect(api).toContain('photos?: { url: string; name?: string }[]');
  });

  it('and has the history call', () => {
    expect(api).toContain('history: (project: string) =>');
    expect(api).toContain('encodeURIComponent(project)');
  });

  it('there is a Record update action, which did not exist', () => {
    expect(ui).toContain('Record update');
    expect(ui).toContain('construction.addItem(updateFor.id, {');
  });

  it('links are taken one per line, blanks dropped', () => {
    expect(ui).toContain('.map((l) => l.trim()).filter(Boolean).map((url) => ({ url }))');
  });

  it('the history panel only loads while it is open', () => {
    expect(ui).toContain('if (!historyOpen) return;');
  });

  it('each month is labelled, and an unknown month says so', () => {
    expect(ui).toContain("{m.month === 'unknown' ? 'Month not recorded' : m.month}");
  });

  it('an unusable link renders AS unusable, with the reason', () => {
    expect(ui).toContain('label={`Unusable link: ${l.problem ?? \'cannot be opened\'}`}');
  });

  it('a usable link opens in a new tab, safely', () => {
    expect(ui).toContain('target="_blank" rel="noopener noreferrer"');
  });

  it('the helper text tells people how to get a link that will still work later', () => {
    expect(ui).toContain('copy the link from the browser bar');
  });
});

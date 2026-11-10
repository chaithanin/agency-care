import { readFileSync } from 'fs';
import { join } from 'path';
// The rule itself, imported and run. `todayVisits.ts` imports nothing but types precisely so this
// is possible — the api jest config cannot load anything reaching `web/src/api/client.ts`, which
// reads `import.meta.env`.
import {
  TodayVisitRow, VISIT_TILE_LABEL, VisitTile, visitFigures, visitTileMatches,
} from '../../../web/src/api/todayVisits';

/**
 * The Dashboard's "Today" card counts the entity this team actually works in (2026-11-10).
 *
 * ── What went wrong ─────────────────────────────────────────────────────────
 *
 * The card was called "Today's Appointments" and counted `appointment` rows. The owner read it at
 * (0) and reported it as a permission bug: a manager not being shown the levels below them. It was
 * not. `gallery-appointment.service.today()` resolves a company-level role to NO filter at all —
 * `visibleTodayOr` returns null and the where clause carries only the date — so (0) was the honest
 * count. The same card's 30-day block read "3 Booked", which is the real shape of that table.
 *
 * This company's daily work is `visitPlan` rows, on another screen entirely. The card was counting
 * the wrong entity, and widening the permission could never have made it non-zero.
 *
 * ── What this test pins ────────────────────────────────────────────────────
 *
 *   1. The figures and the rows behind them are ONE computation over ONE array. The card can be
 *      clicked honestly only because of that; a summary fetched separately from its list is how a
 *      tile reading 3 opens a list of 7 with nothing on screen saying which is right.
 *   2. The four buckets PARTITION the day, and `reported` is explicitly a subset — so a reader who
 *      adds the figures up is not silently overcounting.
 *   3. An unrecognised `VisitStatus` surfaces instead of being absorbed. The enum has eight values
 *      and can gain a ninth without this card hearing about it.
 *   4. The card heading no longer claims to be appointments alone, and the visits block is really
 *      rendered — not merely imported. Measuring an import instead of a render is the mistake that
 *      let twelve tests pass over a deleted `<ScopeNotice />`.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

const AGENCY = { id: 'a1', code: 'AG01', name: 'Blue Horizon' };
const EMP = { id: 'e1', code: 'S01', name: 'Nicky' };

const plan = (id: string, status: string, extra: Partial<TodayVisitRow> = {}): TodayVisitRow => ({
  id,
  planDate: '2026-11-10',
  status,
  workflowTemplate: 'routine_visit',
  agency: AGENCY,
  employee: EMP,
  ...extra,
});

/** A day with every bucket occupied, so no equality below can hold at 0 = 0. */
const DAY: TodayVisitRow[] = [
  plan('done-written', 'done', { report: { id: 'r1', summary: 'Walked the B tower units' } }),
  plan('done-blank', 'done', { report: { id: 'r2', summary: '   ' } }),
  plan('done-noreport', 'done'),
  plan('waiting', 'pending'),
  plan('confirmed', 'confirmed'),
  plan('cancelled', 'cancelled'),
  plan('moved', 'rescheduled'),
];

const TILES: VisitTile[] = ['done', 'reported', 'toGo', 'off'];

describe('Dashboard → Today → the visits block', () => {
  describe('the figures and the rows are one computation', () => {
    it('CONTROL — the fixture occupies every bucket, so the equalities mean something', () => {
      const f = visitFigures(DAY);
      for (const n of [f.planned, f.done, f.reported, f.toGo, f.off]) expect(n).toBeGreaterThan(0);
    });

    it('Planned is the number of rows the table shows — not a separate count', () => {
      expect(visitFigures(DAY).planned).toBe(DAY.length);
    });

    it('every tile equals the number of rows that tile reveals', () => {
      const f = visitFigures(DAY);
      const byTile: Record<VisitTile, number> = { done: f.done, reported: f.reported, toGo: f.toGo, off: f.off };
      for (const t of TILES) {
        expect(DAY.filter((r) => visitTileMatches(t, r)).length).toBe(byTile[t]);
      }
    });

    it('and still does on an empty day', () => {
      const f = visitFigures([]);
      expect([f.planned, f.done, f.reported, f.toGo, f.off, f.unclassified]).toEqual([0, 0, 0, 0, 0, 0]);
    });
  });

  describe('the buckets partition the day, and the subset is really a subset', () => {
    it('Completed + Still to go + Cancelled-or-moved adds up to Planned', () => {
      const f = visitFigures(DAY);
      expect(f.done + f.toGo + f.off).toBe(f.planned);
      expect(f.unclassified).toBe(0);
    });

    it('no row is in two of the three partitioning buckets', () => {
      for (const r of DAY) {
        const hits = (['done', 'toGo', 'off'] as VisitTile[]).filter((t) => visitTileMatches(t, r));
        expect(hits.length).toBe(1);
      }
    });

    it('Written up counts only COMPLETED rows that have a non-blank summary', () => {
      const f = visitFigures(DAY);
      // Three rows are `done`; one has a real summary, one has whitespace, one has no report.
      expect(f.done).toBe(3);
      expect(f.reported).toBe(1);
      expect(DAY.filter((r) => visitTileMatches('reported', r)).map((r) => r.id)).toEqual(['done-written']);
    });

    it('CONTROL — a write-up on a row that is NOT completed is not counted', () => {
      // Otherwise "Written up" would stop being a subset of "Completed" and the hint on the card
      // would be a lie the arithmetic could not catch.
      const rows = [plan('early', 'confirmed', { report: { id: 'r9', summary: 'Notes taken ahead of the visit' } })];
      const f = visitFigures(rows);
      expect(f.reported).toBe(0);
      expect(f.toGo).toBe(1);
    });
  });

  describe('an unknown status surfaces rather than being absorbed', () => {
    it('counts a status none of the buckets recognise as unclassified', () => {
      const rows = [...DAY, plan('weird', 'awaiting_manager_sign_off')];
      const f = visitFigures(rows);
      expect(f.unclassified).toBe(1);
      expect(f.done + f.toGo + f.off).toBe(f.planned - 1);
    });

    it('CONTROL — every status the Prisma enum declares IS classified today', () => {
      // Read out of the schema, not typed here: the point is to fail when the enum grows, naming
      // the value, rather than to agree with a list that was copied once and never checked.
      const schema = readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
      const block = /enum VisitStatus \{([^}]*)\}/.exec(schema);
      expect(block).not.toBeNull();
      const values = [...block![1].matchAll(/^\s*(\w+)/gm)].map((m) => m[1]);
      expect(values.length).toBeGreaterThanOrEqual(8); // the declaration really parsed
      const unknown = values.filter((v) => visitFigures([plan('x', v)]).unclassified > 0);
      expect(unknown).toEqual([]);
    });
  });

  describe('the card says what it covers, and really renders the block', () => {
    const CARD = repo('web', 'src', 'components', 'DashboardAppointments.tsx');
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

    it('CONTROL — comments were stripped and real code survived', () => {
      // Both files discuss the old heading in prose; without this the assertions below could be
      // satisfied, or defeated, by a comment. Measuring prose instead of code has happened
      // repeatedly in this repo.
      const src = strip(readFileSync(CARD, 'utf8'));
      expect(src).toContain('export default function DashboardAppointments');
      expect(src).not.toContain('owner, 2026-11-10');
    });

    it('the card title is no longer appointments-only', () => {
      const src = strip(readFileSync(CARD, 'utf8'));
      expect(src).not.toContain("Today&apos;s Appointments");
    });

    it('and the visits block is RENDERED, not merely imported', () => {
      const src = strip(readFileSync(CARD, 'utf8'));
      expect(src).toContain('<DashboardTodayVisits');
    });

    it('the appointments half is HIDDEN behind one named switch, and it is off', () => {
      // owner, 2026-11-10: "ซ่อนไว้ยังไม่ต้องแสดง" — hidden, not deleted, so it comes back by
      // flipping one line.
      //
      // This test exists because the order assertions below read SOURCE TEXT, and source text
      // survives being wrapped in a false condition: when the block was first hidden, all 916
      // tests still passed while no user could see it. A suite that cannot tell "rendered" from
      // "present in the file" is the exact failure this file's header warns about.
      const src = strip(readFileSync(CARD, 'utf8'));
      expect(src).toContain('const SHOW_TODAY_APPOINTMENTS = false;');
      // the gate WRAPS the render, rather than merely existing somewhere in the file
      expect(src).toContain('{SHOW_TODAY_APPOINTMENTS && <>');
    });

    it('and hidden means NOT FETCHED — no request whose answer nobody can see', () => {
      const src = strip(readFileSync(CARD, 'utf8'));
      const at = src.indexOf('const loadToday =');
      expect(at).toBeGreaterThan(-1);
      expect(src.slice(at, at + 260)).toContain('if (!SHOW_TODAY_APPOINTMENTS) return;');
    });

    it('CONTROL — the 30-day block is a SEPARATE Paper and is not gated', () => {
      // The owner asked for the Today half only. If the switch ever swallowed the period block
      // too, every appointment figure on the page would vanish together.
      const src = strip(readFileSync(CARD, 'utf8'));
      const gate = src.indexOf('{SHOW_TODAY_APPOINTMENTS && <>');
      const gateEnd = src.indexOf('</>}', gate);
      const period = src.indexOf('Appointments — last ');
      expect(gate).toBeGreaterThan(-1);
      expect(gateEnd).toBeGreaterThan(gate);
      expect(period).toBeGreaterThan(gateEnd); // outside the gated region
      expect(src).toContain('galleryApi.stats('); // and its own fetch is untouched
    });

    it('VISITS comes FIRST, above the appointments half (owner, 2026-11-10)', () => {
      // Measured over thirty days this company books THREE appointments, so that half reads (0)
      // on about twenty-seven days in thirty — correctly. Opening the card with a correct zero
      // is what made it get reported as "no rows" twice. The day's actual work goes first.
      const src = strip(readFileSync(CARD, 'utf8'));
      const visits = src.indexOf('<DashboardTodayVisits');
      const appts = src.indexOf('APPOINTMENTS ({items.length})');
      expect(visits).toBeGreaterThan(-1);
      expect(appts).toBeGreaterThan(-1);
      expect(visits).toBeLessThan(appts);
    });

    it('and the appointment-only buttons travel with the appointments half', () => {
      // Left in the card header they would hang above the visits block and read as controls for
      // it — "New appointment" over a list of visit plans.
      const src = strip(readFileSync(CARD, 'utf8'));
      const appts = src.indexOf('APPOINTMENTS ({items.length})');
      for (const btn of ['All appointments', 'New appointment']) {
        expect(src.indexOf(btn)).toBeGreaterThan(appts);
      }
    });

    it('each half still carries its own count, so neither number means two entities', () => {
      const src = strip(readFileSync(CARD, 'utf8'));
      expect(src).toContain('APPOINTMENTS ({items.length})');
      const visits = strip(readFileSync(repo('web', 'src', 'components', 'DashboardTodayVisits.tsx'), 'utf8'));
      expect(visits).toContain('({f.planned})');
    });

    it('the block asks the server for the BANGKOK business day', () => {
      // `listPlans` matches `planDate` for exact equality, so a UTC "today" asks for the wrong day
      // for every reader before 07:00 local — the boundary class this repo has `today.ts` for.
      const visits = strip(readFileSync(repo('web', 'src', 'components', 'DashboardTodayVisits.tsx'), 'utf8'));
      expect(visits).toContain('businessToday()');
      expect(visits).toContain("'/visits/plans'");
      expect(visits).not.toContain('toISOString');
    });

    it('CONTROL — those files are the real components, not empty or mis-pathed', () => {
      for (const f of [CARD, repo('web', 'src', 'components', 'DashboardTodayVisits.tsx')]) {
        expect(readFileSync(f, 'utf8').length).toBeGreaterThan(2000);
      }
    });
  });

  describe('the chip wording exists for every tile', () => {
    it('no tile can show "Showing: undefined"', () => {
      for (const t of TILES) expect(VISIT_TILE_LABEL[t]).toMatch(/\S/);
    });
  });
});

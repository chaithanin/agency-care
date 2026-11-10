import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * "Today's Plan" and "Completed" open the rows they counted (2026-11-10).
 *
 * These were the last two dead figures on the Visit Summary compliance card; the three beside them
 * — Pending Reports, No Plan Today, Plans w/o Report — were wired in #312–#314.
 *
 * ── The property worth pinning ──────────────────────────────────────────────
 *
 * Not "the tile is clickable". A tile that opens a list showing a DIFFERENT number than the tile
 * is worse than a tile that does not open, because the reader cannot tell which of the two is
 * lying and both look official. So what this file pins is that each figure and the list it opens
 * are ONE computation:
 *
 *   todayPlan  = todayPlans.length          ←→  /today-plans/visible      returns `plans`
 *   completed  = visited.length - incomplete.length
 *                                           ←→  /completed-visits/visible returns `complete`
 *
 * The second only holds because `complete` and `incomplete` partition `visited` — both are
 * filters of the same array on the same predicate, one negated. If someone later gives `complete`
 * its own predicate, the subtraction stops describing it and the tile and the list drift apart
 * with nothing on screen saying so. That is the assertion below, and it is the whole point.
 *
 * ── And that the endpoints exist ────────────────────────────────────────────
 *
 * A mistyped path does not throw: axios 404s, the dialog shows its empty state, and "Nothing
 * completed yet" reads as a fact about the business. So the page's `endpoint=` strings are checked
 * against the routes the controller actually declares, with a fake path as the negative control.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = repo('api', 'src', 'visit', 'visit.service.ts');
const CONTROLLER = repo('api', 'src', 'visit', 'visit.controller.ts');
const PAGE = repo('web', 'src', 'pages', 'VisitSummaryReportPage.tsx');

/** Comments discuss these figures at length; an assertion must not be satisfied by prose. */
const strip = (t: string) =>
  t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

const service = strip(readFileSync(SERVICE, 'utf8'));
const controller = strip(readFileSync(CONTROLLER, 'utf8'));
const page = strip(readFileSync(PAGE, 'utf8'));

describe('Visit Summary → the last two figures open their rows', () => {
  describe('CONTROL — the files are real and the comment stripper did not eat the code', () => {
    it('each file still contains the declaration it is named for', () => {
      expect(service).toContain('export class VisitService');
      expect(controller).toContain('export class VisitController');
      expect(page).toContain('export default function VisitSummaryReportPage');
    });

    it('and prose that only ever appears in a comment is gone', () => {
      // All three files explain these figures in comments. Without this control, every
      // `toContain` below could be passing on a sentence rather than on behaviour.
      expect(service).not.toContain('flagged for the owner');
      expect(page).not.toContain('See todayVisitBreakdown()');
    });
  });

  describe('the figure and the list are one computation', () => {
    it('`complete` and `incomplete` partition `visited` on one predicate', () => {
      // This is what makes `visited.length - incomplete.length` a correct description of
      // `complete`. Give either side its own predicate and the card starts lying.
      expect(service).toContain('complete: visited.filter(isComplete)');
      expect(service).toContain('incomplete: visited.filter((p) => !isComplete(p))');
      expect(service).toMatch(/const isComplete = \(p: \(typeof plans\)\[number\]\) =>/);
      // One definition of it, not two.
      expect(service.match(/const isComplete =/g) ?? []).toHaveLength(1);
    });

    it('the Completed tile is still counted by subtracting the other half', () => {
      expect(service).toContain('const plansWithoutReport = incomplete.length;');
      expect(service).toContain('const completed = visited.length - plansWithoutReport;');
    });

    it('and its list returns that same `complete` array', () => {
      const at = service.indexOf('async completedVisitsVisible(');
      expect(at).toBeGreaterThan(-1);
      const body = service.slice(at, at + 320);
      expect(body).toContain('const { complete } = await this.todayVisitBreakdown(');
      expect(body).toContain('return complete.map((p) => this.planRow(p));');
    });

    it("Today's Plan is `plans.length`, and its list returns that same `plans`", () => {
      expect(service).toContain('todayPlan: todayPlans.length,');
      const at = service.indexOf('async todayPlansVisible(');
      expect(at).toBeGreaterThan(-1);
      const body = service.slice(at, at + 320);
      expect(body).toContain('const { plans } = await this.todayVisitBreakdown(');
      expect(body).toContain('return plans.map((p) => this.planRow(p));');
    });

    it('all four come off ONE breakdown, so one where-clause decides all of them', () => {
      // The figure's scope and the list's scope cannot differ if there is only one fetch.
      for (const caller of [
        'async complianceKpi(',
        'async todayPlansVisible(',
        'async completedVisitsVisible(',
        'async plansWithoutReportVisible(',
      ]) {
        const at = service.indexOf(caller);
        expect(at).toBeGreaterThan(-1);
        expect(service.slice(at, at + 520)).toContain('this.todayVisitBreakdown(');
      }
    });

    it('CONTROL — and that breakdown scopes on the caller rather than the whole company', () => {
      // Without this the lists would be honest about the figure and wrong about who may read it.
      const at = service.indexOf('private async todayVisitBreakdown(');
      expect(at).toBeGreaterThan(-1);
      const body = service.slice(at, at + 420);
      expect(body).toContain('await this.buildRoleFilter(user)');
      expect(body).toContain('where: { ...roleFilter, planDate }');
    });
  });

  describe('the endpoints the page opens are routes the API declares', () => {
    /** Every GET the visits controller exposes, as a full path. */
    const declared = [...controller.matchAll(/@Get\('([^']*)'\)/g)]
      .map((m) => `/visits/${m[1]}`.replace(/\/$/, ''));

    it('CONTROL — the route sweep found the controller, not nothing', () => {
      expect(declared.length).toBeGreaterThan(20);
      // +CONTROL: a path that has been live since #312.
      expect(declared).toContain('/visits/pending-reports/visible');
      // −CONTROL: if the matcher were returning everything, this would be in there too.
      expect(declared).not.toContain('/visits/zzz-not-a-real-route');
    });

    it('every endpoint this page fetches is one of them', () => {
      const used = [...page.matchAll(/endpoint="([^"]+)"/g)].map((m) => m[1]);
      expect(used).toContain('/visits/today-plans/visible');
      expect(used).toContain('/visits/completed-visits/visible');
      expect(used).toHaveLength(5); // all five figures that open rows
      expect(used.filter((u) => !declared.includes(u))).toEqual([]);
    });

    it('and both new handlers receive the caller, which is what scopes them', () => {
      // No `@Roles` on these, same as their three live siblings — the filter that matters is that
      // the handler is HANDED the caller and passes them down. A handler that ignores the caller
      // is the one to worry about.
      for (const route of ['today-plans/visible', 'completed-visits/visible']) {
        const at = controller.indexOf(`@Get('${route}')`);
        expect(at).toBeGreaterThan(-1);
        expect(controller.slice(at, at + 240)).toContain('@CurrentUser() user: RequestUser');
      }
    });
  });

  describe('the tiles are wired, and the dialogs are rendered', () => {
    it("both tiles take an onClick", () => {
      expect(page).toMatch(/<Kpi label="Today's Plan" value=\{kpi\.todayPlan\} onClick=/);
      expect(page).toMatch(/<Kpi label="Completed" value=\{kpi\.completed\}[\s\S]{0,80}?onClick=/);
    });

    it('CONTROL — and `Kpi` really draws nothing clickable without one', () => {
      // Otherwise "wired" above would be decoration: DrillDown returns the children untouched
      // when it has no destination, which is why a tile cannot fake the affordance.
      const drill = readFileSync(repo('web', 'src', 'components', 'DrillDown.tsx'), 'utf8');
      expect(drill).toContain('if (!to && !onClick) return <>{children}</>');
      expect(page).toMatch(/<DrillDown onClick=\{onClick\}/);
    });

    it('each tile opens its own dialog, and each dialog can be closed', () => {
      for (const [setter, dialogTitle] of [
        ['setTodayPlanOpen', "Today's plans"],
        ['setCompletedOpen', 'Completed today'],
      ]) {
        expect(page).toContain(`${setter}(true)`);
        expect(page).toContain(`${setter}(false)`);
        expect(page).toContain(`title="${dialogTitle}"`);
      }
    });

    it('a row opens the one plan it names', () => {
      // The exact destination: not /plans, which carries its own date range.
      expect(page.match(/navigate\(`\/visits\/\$\{r\.planId\}`\)/g) ?? []).toHaveLength(4);
    });

    it('both dialogs are the SHARED one, not a fourth and fifth copy', () => {
      expect(page.match(/<FigureRowsDialog</g) ?? []).toHaveLength(5);
      expect(page.match(/function FigureRowsDialog</g) ?? []).toHaveLength(1);
    });

    it('a filtered-empty list does not borrow the wording of an empty day', () => {
      // "Nothing completed yet" must say what it means, because a reader takes it as a fact
      // about the business rather than about a query.
      expect(page).toContain('No visit today has both been checked into and had its report finished.');
    });
  });
});

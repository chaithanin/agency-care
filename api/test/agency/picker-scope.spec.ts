import { readFileSync } from 'fs';
import { join } from 'path';
import { AGENCY_PICKER_MAX } from '../../src/agency/agency.service';

/**
 * `GET /agencies/picker` — a dropdown's worth of agency, with the viewer's own visibility.
 *
 * It exists because `GET /agencies` was answering this question at 1.04s (p95) by reading a
 * 121-column row and an assignments join per agency, and because the two obvious cheaper answers
 * both lose rows without saying so:
 *
 *   · `/agencies/options` caps at 30 in the service — a type-ahead, not a list;
 *   · passing `limit` instead of the `take` nobody reads caps at 500, below today's ~790.
 *
 * So the three things this file pins are the three a caller cannot see from the endpoint's name,
 * and each is a way to lose rows quietly: **which fields**, **how many rows**, and **whose rows**.
 */

const api = (...p: string[]) => join(__dirname, '..', '..', 'src', ...p);
const SERVICE = readFileSync(api('agency', 'agency.service.ts'), 'utf8');
const CONTROLLER = readFileSync(api('agency', 'agency.controller.ts'), 'utf8');
const pickerBody = SERVICE.slice(SERVICE.indexOf('async picker('), SERVICE.indexOf('async list('));

describe('whose rows — the visibility rule is shared, not copied', () => {
  // Owner, 2026-12-10: the rule is now the shared sight (common/customer-sight.ts) - own assignments,
  // deal agencies, and the team of the leader set on it; managers all. The closer role no longer
  // widens it. These assert that rule, not the old closer ladder.
  it('CALLS the same helper list() calls', () => {
    expect(pickerBody).toContain('this.viewerScope(user)');
    expect(SERVICE).toMatch(/async list\([\s\S]*?this\.viewerScope\(user\)/);
  });

  it('there is exactly ONE place that derives the scope', () => {
    // The comment on viewerScope records what the four hand-written copies cost: a closer who led
    // a team they were not filed under saw only their own agencies here, and the whole team's in
    // the Visit Matrix. A second derivation is how that happens again.
    expect((SERVICE.match(/agencySightWhere\(/g) ?? []).length).toBe(1);
    expect(SERVICE).toContain('return agencySightWhere(await this.sight.sightFor(user));');
    expect(SERVICE).not.toMatch(/levelFor\(user\)/);
    expect(SERVICE).not.toMatch(/teamEmployeeIds\(user\)/);
  });

  it('does NOT re-derive the scope inside picker', () => {
    for (const forbidden of ['levelFor', 'teamEmployeeIds', 'COMPANY_WIDE_ROLES', 'sightFor', 'agencySightWhere']) {
      expect(pickerBody).not.toContain(forbidden);
    }
  });

  it('keeps the scope in an AND, so the search cannot replace it', () => {
    expect(pickerBody).toContain('if (scoped) and.push(scoped);');
    expect(pickerBody).toContain('const where: Prisma.AgencyWhereInput = { AND: and };');
  });
});

describe('which fields — a picker, not a record', () => {
  it('SELECTS id, code and name only', () => {
    expect(pickerBody).toMatch(/select:\s*\{\s*id:\s*true,\s*code:\s*true,\s*name:\s*true\s*\}/);
  });

  it('does not read the wide columns the slow endpoint reads', () => {
    for (const col of ['AGENCY_BULK_OMIT', 'assignments:', '_count:', 'visitPlans:']) {
      expect(pickerBody).not.toContain(col);
    }
  });
});

describe('how many rows — the cap reports itself', () => {
  it('is capped', () => {
    expect(pickerBody).toContain('take: AGENCY_PICKER_MAX');
  });

  it('the cap clears today\'s agency count with room — 30 and 500 did not', () => {
    expect(AGENCY_PICKER_MAX).toBeGreaterThan(1000);
  });

  it('RETURNS total and truncated, so a short answer is visible', () => {
    // A cap nobody is told about is the failure this endpoint was written to avoid: a name simply
    // missing from a dropdown looks like bad data, not a truncated response.
    expect(pickerBody).toContain('this.prisma.agency.count({ where })');
    expect(pickerBody).toMatch(/return \{ items, total, truncated: total > items\.length \}/);
  });
});

describe('the route is reachable', () => {
  it('IS registered', () => {
    expect(CONTROLLER).toMatch(/@Get\('picker'\)/);
  });

  it('sits ABOVE @Get(\':id\'), or Nest matches "picker" as an agency id', () => {
    // By LINE, and only lines that are the decorator itself. The first version of this used
    // indexOf on the whole file and failed — on the string `@Get(':id')` inside the comment
    // directly above the route, which warns about this very ordering. It measured prose.
    const lines = CONTROLLER.split('\n').map((l) => l.trim());
    const at = (needle: string) => lines.findIndex((l) => l === needle);
    const picker = at("@Get('picker')");
    const byId = at("@Get(':id')");
    expect(picker).toBeGreaterThan(-1);
    expect(byId).toBeGreaterThan(-1);
    expect(picker).toBeLessThan(byId);
  });

  it('takes the caller, since the answer depends on who is asking', () => {
    const decl = CONTROLLER.slice(CONTROLLER.indexOf("@Get('picker')"));
    expect(decl.slice(0, 220)).toContain('@CurrentUser()');
  });
});

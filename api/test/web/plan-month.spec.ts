import { readFileSync } from 'fs';
import { join } from 'path';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { isPlanMonth, nextPlanMonth } from '../../../web/src/utils/planMonth';
import { GeneratePlanDto } from '../../src/assignment-plan/assignment-plan.dto';

// Owner, 2026-12-15: in December the "Generate New AI Plan" dialog offered month "2026-13".
describe('the month a new AI assignment plan is for', () => {
  it('is next month, rolling into the next year in December', () => {
    expect(nextPlanMonth(new Date(2026, 11, 15))).toBe('2027-01');
    expect(nextPlanMonth(new Date(2026, 11, 31, 23, 59))).toBe('2027-01');
    expect(nextPlanMonth(new Date(2026, 0, 31))).toBe('2026-02');
    expect(nextPlanMonth(new Date(2026, 7, 1))).toBe('2026-09');
  });

  it('accepts only months 01 to 12', () => {
    expect(isPlanMonth('2027-01')).toBe(true);
    expect(isPlanMonth(' 2026-12 ')).toBe(true);
    for (const bad of ['2026-13', '2026-00', '2026-1', '26-01', '2026/01', '']) expect(isPlanMonth(bad)).toBe(false);
  });

  it('the dialog uses them, not getMonth() + 2', () => {
    const src = readFileSync(join(__dirname, '../../../web/src/pages/AssignmentManagementPage.tsx'), 'utf8');
    expect(src).not.toMatch(/getMonth\(\) \+ 2/);
    expect(src).toMatch(/useState\(\(\) => nextPlanMonth\(\)\)/);
    expect(src).toMatch(/isPlanMonth\(period\)/);
  });

  it('the API refuses month 13 and still takes a suffixed period', async () => {
    const errs = async (period: string) => (await validate(plainToInstance(GeneratePlanDto, { period }))).length;
    expect(await errs('2026-13')).toBeGreaterThan(0);
    expect(await errs('2026-00')).toBeGreaterThan(0);
    expect(await errs('2027-01')).toBe(0);
    expect(await errs('2026-07A')).toBe(0);
  });
});

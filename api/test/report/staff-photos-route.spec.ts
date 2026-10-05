import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ReportController } from '../../src/report/report.controller';

/**
 * The web app's URL has to match the route the server actually declares (owner, 2026-10-02).
 *
 * This test exists because of a real mistake. The staff photo directory was added as
 * `@Controller('reports')` + `@Get('staff-photos')`, and the hook that reads it asked for
 * `/report/staff-photos` - singular. Both halves compiled, the typechecker was happy, every unit
 * test passed, and the page looked fine, because the hook swallows a failure into initials on
 * purpose. Nothing but calling the deployed route could have found it, and that is far too late.
 *
 * So the two halves are compared here instead: the prefix and path off the controller's own
 * decorator metadata, against the literal the hook sends. A rename on either side fails this test.
 */
const PATH_METADATA = 'path';

const prefix = Reflect.getMetadata(PATH_METADATA, ReportController) as string;
const routePath = Reflect.getMetadata(PATH_METADATA, ReportController.prototype.staffPhotos) as string;
const serverRoute = `/${prefix}/${routePath}`.replace(/\/+/g, '/');

const hookSource = readFileSync(
  join(__dirname, '..', '..', '..', 'web', 'src', 'hooks', 'useStaffPhotos.ts'),
  'utf8',
);

describe('the staff photo directory route', () => {
  it('is declared where the web app looks for it', () => {
    expect(serverRoute).toBe('/reports/staff-photos');
    // The URL the hook actually sends, read out of its source rather than assumed.
    const called = /api\.get<StaffPhotos>\('([^']+)'\)/.exec(hookSource)?.[1];
    expect(called).toBe(serverRoute);
  });

  it('still swallows a failure into initials, so a bad response never breaks a report', () => {
    // Deliberate, and the reason the mistake above was invisible - worth keeping, worth stating.
    expect(hookSource).toMatch(/\.catch\(\(\)\s*=>\s*EMPTY\)/);
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';
import { PURPOSE_LABELS as GALLERY } from '../../src/appointment/gallery.rules';
import { OFFICE_VISIT_LABELS as FEED } from '../../src/home/feed.rules';

/**
 * A new Purpose of Visit (owner, 2027-01-02, on the Office Visit form): "Walk-In customers comes just
 * to see Units but now they have no intensions to Buy". It is one more chip beside the others, and
 * it reads the same wherever a visit's purpose is shown: the Home feed, the gallery's filter and the
 * CRM 360 figures.
 */
const web = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'api', 'officeVisits.ts'), 'utf8');
const crm = readFileSync(join(__dirname, '..', '..', 'src', 'crm360', 'crm360.service.ts'), 'utf8');

/** The form's list, as the screen shows it. */
const FORM = Object.fromEntries(
  [...web.slice(web.indexOf('export const PURPOSES = ['), web.indexOf('] as const;', web.indexOf('export const PURPOSES = [')))
    .matchAll(/\{ key: '([a-z_]+)', label: '([^']+)', emoji: '[^']+' \}/g)].map((m) => [m[1], m[2]]),
);

const LABEL = 'Walk-in: just viewing units, not buying yet';

describe('Walk-in: just viewing units, not buying yet', () => {
  it('is a chip on the Office Visit form', () => {
    expect(FORM.walk_in_viewing).toBe(LABEL);
    expect(web).toContain(`{ key: 'walk_in_viewing', label: '${LABEL}', emoji: '🚶' },`);
  });

  it('reads the same in the Home feed, the gallery filter and CRM 360', () => {
    expect(FEED.walk_in_viewing).toBe(LABEL);
    expect(GALLERY.walk_in_viewing).toBe(LABEL);
    expect(crm).toContain(`walk_in_viewing: '${LABEL}',`);
  });

  it('every purpose on the form reads the same in the feed and the gallery (none left as a raw key)', () => {
    expect(Object.keys(FORM).length).toBeGreaterThanOrEqual(21);
    for (const [key, label] of Object.entries(FORM)) {
      expect([key, FEED[key]]).toEqual([key, label]);
      expect([key, GALLERY[key]]).toEqual([key, label]);
      expect(crm).toContain(`${key}: '${label}'`);
    }
  });
});

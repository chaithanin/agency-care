import { readFileSync } from 'fs';
import { join } from 'path';
import { BOOKING_SYSTEM_URL } from '../../../web/src/utils/bookingTabs';

// Owner, 2026-12-15: a big "Booking System" button on the Booking page.
describe('the Booking System button', () => {
  it('opens the booking system the API is set up for, in a new tab', () => {
    const cfg = readFileSync(join(__dirname, '../../src/integration/integration.config.ts'), 'utf8');
    expect(cfg).toContain(`'CTN_APP_URL', '${BOOKING_SYSTEM_URL}'`);
    const page = readFileSync(join(__dirname, '../../../web/src/pages/BookingHubPage.tsx'), 'utf8');
    expect(page).toMatch(/href=\{BOOKING_SYSTEM_URL\} target="_blank" rel="noopener noreferrer"/);
    expect(page).toMatch(/Booking System\s*<\/Button>/);
  });
});

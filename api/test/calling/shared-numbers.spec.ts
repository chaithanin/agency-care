import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildAgencyPhoneIndex, type AgencyNumber } from '../../src/calling/agency-phone-match.rules';
import { sharedNumbers } from '../../src/calling/shared-numbers.rules';

/**
 * The list of numbers on more than one agency (owner, 2026-11-19: "make the list of duplicate
 * numbers"). These are the numbers the call rule refuses to guess on; the list names the agencies,
 * the field each one wrote the number in, and how many unlinked calls are waiting on it.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
const AGENCIES = [
  { id: 'a1', name: 'Royal Property', code: 'C001' },
  { id: 'a2', name: 'Bangkok Homes', code: 'C002' },
  { id: 'a3', name: 'Sea View', code: null },
];
const NUMBERS: AgencyNumber[] = [
  { agencyId: 'a1', raw: '081-234-5678', source: 'agency_phone' },
  { agencyId: 'a2', raw: '+66 81 234 5678', source: 'staff_phone' }, // same number, other agency
  { agencyId: 'a2', raw: '0812345678', source: 'deal_agent_phone' },  // and again on a2's deal
  { agencyId: 'a3', raw: '0899999999', source: 'agency_phone' },      // only on a3 - not shared
];
const index = buildAgencyPhoneIndex({ numbers: NUMBERS });

describe('numbers on more than one agency', () => {
  const rows = sharedNumbers({
    index, numbers: NUMBERS, agencies: AGENCIES,
    unlinkedCalls: [
      { direction: 'outbound', toNumber: '0812345678', startedAt: '2026-11-18T03:00:00Z' },
      { direction: 'inbound', fromNumber: '+66812345678', startedAt: '2026-11-19T02:00:00Z' },
      { direction: 'outbound', toNumber: '0899999999', startedAt: '2026-11-19T02:00:00Z' }, // a3 only
    ],
  });

  it('lists only a number two or more agencies have', () => {
    expect(rows).toHaveLength(1);
    expect(rows[0].number).toBe('081-234-5678');
  });
  it('names each agency and the fields it wrote the number in', () => {
    expect(rows[0].agencies).toEqual([
      { agencyId: 'a2', name: 'Bangkok Homes', code: 'C002', fields: ['deal_agent_phone', 'staff_phone'] },
      { agencyId: 'a1', name: 'Royal Property', code: 'C001', fields: ['agency_phone'] },
    ]);
  });
  it('counts the unlinked calls on it, however the number was written, and the latest', () => {
    expect(rows[0].calls).toBe(2);
    expect(rows[0].lastCallAt).toBe('2026-11-19T02:00:00.000Z');
  });
  it('uses OUR side of no call - an inbound call counts by the caller', () => {
    const r = sharedNumbers({ index, numbers: NUMBERS, agencies: AGENCIES, unlinkedCalls: [{ direction: 'inbound', fromNumber: '0811111111', toNumber: '0812345678' }] });
    expect(r[0].calls).toBe(0);
  });
  it('control: no shared number, no rows', () => {
    const solo = buildAgencyPhoneIndex({ numbers: [NUMBERS[3]] });
    expect(sharedNumbers({ index: solo, numbers: [NUMBERS[3]], agencies: AGENCIES, unlinkedCalls: [] })).toEqual([]);
  });
  it('the busiest number first', () => {
    const nums: AgencyNumber[] = [
      ...NUMBERS,
      { agencyId: 'a1', raw: '0822222222', source: 'agency_whatsapp' },
      { agencyId: 'a3', raw: '0822222222', source: 'promotion_contact_phone' },
    ];
    const idx = buildAgencyPhoneIndex({ numbers: nums });
    const calls = Array.from({ length: 5 }, () => ({ direction: 'outbound', toNumber: '0822222222' }));
    const r = sharedNumbers({ index: idx, numbers: nums, agencies: AGENCIES, unlinkedCalls: calls });
    expect(r.map((x) => x.number)).toEqual(['0822222222', '081-234-5678']);
  });
});

describe('route and page', () => {
  const ctl = read('api', 'src', 'calling', 'calling.controller.ts');
  const svc = read('api', 'src', 'calling', 'calling.service.ts');
  const page = read('web', 'src', 'pages', 'CallsPage.tsx');
  it('managers only', () => {
    const i = ctl.indexOf("@Get('shared-numbers')");
    expect(i).toBeGreaterThan(-1);
    expect(ctl.slice(Math.max(0, ctl.lastIndexOf('\n', i - 2) - 60), i)).toContain("@Roles('admin', 'super_admin', 'manager')");
  });
  it('built from the same index the sync links with, our devices excluded the same way', () => {
    expect(svc).toContain('loadAgencyNumbers(this.prisma, unlinked.map(ourSideNumber))');
    expect(svc).toContain('buildAgencyPhoneIndex(loaded)');
    expect(read('api', 'src', 'calling', 'agency-phone-index.ts')).toContain('return buildAgencyPhoneIndex(await loadAgencyNumbers(db, ourExtra));');
  });
  it('the Call Log shows managers the count and opens the list', () => {
    expect(page).toContain("'/calls/shared-numbers'");
    expect(page).toContain('<SharedNumbersDialog');
    expect(page).toMatch(/isMgr && shared\.length > 0/);
  });
});

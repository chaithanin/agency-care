import {
  applyTypeRules,
  asciiFileName,
  missingFieldsError,
  pickLastVisit,
} from './visit-fields.rules';

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('fields follow the visit type', () => {
  it('an Agency Visit needs an agency, and forgets the customer and the unit', () => {
    const out = applyTypeRules('agency_visit', { agencyId: 'ag1', customerName: 'Somchai', unitNo: 'A-101' });
    expect(out.missing).toEqual([]);
    expect(out.patch).toMatchObject({ customerName: null, unitNo: null });
    expect(out.cleared).toEqual(['customerName', 'unitNo']);
  });

  it('a Site Visit needs a customer and a project, and forgets the agent', () => {
    const out = applyTypeRules('site_visit', { customerName: 'Somchai', projectId: 'p1', agencyStaffId: 'st1' });
    expect(out.missing).toEqual([]);
    expect(out.cleared).toEqual(['agencyStaffId']);
    expect(out.patch.agencyStaffId).toBeNull();
  });

  it('Other forgets the agency, the customer and the project — and the agent with the agency', () => {
    const out = applyTypeRules('other', {
      discussionTopics: ['Something'], agencyId: 'ag1', agencyStaffId: 'st1', customerName: 'X', projectId: 'p1',
    });
    expect(out.cleared).toEqual(['agencyId', 'customerName', 'projectId', 'agencyStaffId']);
    expect(out.patch).toMatchObject({ agencyId: null, agencyStaffId: null, customerName: null, projectId: null });
  });

  it('clears a hidden field even when the form never sent it — switching type must not leave it behind', () => {
    const out = applyTypeRules('agency_visit', { agencyId: 'ag1' });
    expect(out.patch).toMatchObject({ customerName: null, unitNo: null });
    expect(out.cleared).toEqual([]); // nothing was set, so nothing is reported as cleared
  });

  it('says what is missing by name, never "Something went wrong"', () => {
    const out = applyTypeRules('site_visit', { customerName: '', projectId: null });
    expect(missingFieldsError('site_visit', out.missing)).toBe('Site Visit needs Customer and Project.');
    expect(missingFieldsError('agency_visit', applyTypeRules('agency_visit', {}).missing)).toBe('Agency Visits Us needs Agency.');
    expect(missingFieldsError('other', [])).toBeNull();
  });

  it('treats an empty array as missing — a discussion topic of [] is not a topic', () => {
    expect(applyTypeRules('other', { discussionTopics: [] }).missing).toEqual(['discussionTopics']);
    expect(applyTypeRules('other', { discussionTopics: ['Price'] }).missing).toEqual([]);
  });
});

describe('Last Visit is computed', () => {
  it('takes the newest of the office visits and the check-ins', () => {
    const out = pickLastVisit([
      { at: D('2026-09-10'), source: 'office_visit', by: 'John' },
      { at: D('2026-09-17'), source: 'checkin', by: 'Sarah' },
      { at: D('2026-08-28'), source: 'office_visit', by: 'May' },
    ]);
    expect(out?.by).toBe('Sarah');
    expect(out?.source).toBe('checkin');
  });

  it('falls back to the date typed in before the system only when there is nothing logged', () => {
    const legacy = { at: D('2025-01-01'), source: 'recorded_before_the_system' as const };
    expect(pickLastVisit([legacy])?.source).toBe('recorded_before_the_system');
    expect(pickLastVisit([legacy, { at: D('2024-01-01'), source: 'office_visit' }])?.source).toBe('office_visit');
  });

  it('is null when nothing is known — never a guess', () => {
    expect(pickLastVisit([])).toBeNull();
    expect(pickLastVisit([{ at: null, source: 'office_visit' }])).toBeNull();
  });
});

describe('file names', () => {
  it('reduces a name to ASCII, because non-ASCII names have broken the build', () => {
    expect(asciiFileName('ใบเสร็จ.pdf')).toBe('file.pdf'); // the extension survives, the rest cannot
    expect(asciiFileName('site visit ห้อง A-101.jpg')).toBe('site_visit_A-101.jpg');
    expect(asciiFileName('a/b:c*d.png')).toBe('a-b-c-d.png');
  });

  it('never returns an empty name', () => {
    expect(asciiFileName('ภาพ')).toBe('file');
    expect(asciiFileName('')).toBe('file');
  });
});

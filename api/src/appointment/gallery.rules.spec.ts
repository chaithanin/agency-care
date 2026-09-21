import {
  GalleryInput, assignees, canWrite, cleanFields, cleanReason, defaultCustomerKind, diff, parseTimes, stateError,
} from './gallery.rules';

const agencyBooking = (over: Partial<GalleryInput> = {}): GalleryInput => ({
  meetingMode: 'marina_office', source: 'agency', agencyId: 'ag1', bringsCustomer: 'yes', customerKind: 'new',
  customerName: 'Mr. Lee', purposes: ['buy_condo'], saleId: 'u1', ...over,
});
const directBooking = (over: Partial<GalleryInput> = {}): GalleryInput => ({
  meetingMode: 'online_meeting', source: 'direct', directChannel: 'online', onlineChannel: 'facebook',
  customerName: 'Ms. Kim', customerKind: 'existing', purposes: ['video_call'], saleId: 'u1', ...over,
});
const fields = (raw: GalleryInput) => {
  const r = cleanFields(raw);
  if ('error' in r) throw new Error(r.error);
  return r.fields;
};
const errorOf = (raw: GalleryInput) => {
  const r = cleanFields(raw);
  return 'error' in r ? r.error : null;
};

describe('who is coming — Agency', () => {
  it('accepts an agency bringing a new customer', () => {
    expect(fields(agencyBooking())).toMatchObject({ source: 'agency', agencyId: 'ag1', bringsCustomer: 'yes', customerKind: 'new', customerName: 'Mr. Lee' });
  });

  it('needs the agency, and whether a customer is coming', () => {
    expect(errorOf(agencyBooking({ agencyId: '' }))).toMatch(/agency/);
    expect(errorOf(agencyBooking({ bringsCustomer: null }))).toMatch(/bringing a customer/);
  });

  it('asks new or existing only when a customer is coming — and clears it when not', () => {
    expect(errorOf(agencyBooking({ customerKind: null }))).toMatch(/new or existing/);
    const f = fields(agencyBooking({ bringsCustomer: 'no', customerKind: 'existing', customerName: 'left over' }));
    expect(f).toMatchObject({ bringsCustomer: 'no', customerKind: null, customerName: null });
  });

  it('never keeps Direct-Customer fields on an agency booking', () => {
    const f = fields(agencyBooking({ directChannel: 'online', onlineChannel: 'facebook', leadId: 'l1' }));
    expect(f.directChannel).toBeNull();
    expect(f.onlineChannel).toBeNull();
  });
});

describe('who is coming — Direct Customer', () => {
  it('accepts Online with a channel', () => {
    expect(fields(directBooking())).toMatchObject({ source: 'direct', directChannel: 'online', onlineChannel: 'facebook', agencyId: null, bringsCustomer: null });
  });

  it('accepts Call, which has no channel', () => {
    const f = fields(directBooking({ directChannel: 'call', onlineChannel: 'facebook' }));
    expect(f).toMatchObject({ directChannel: 'call', onlineChannel: null });
  });

  it('refuses "Direct Call" as an online channel — it is its own branch now', () => {
    expect(errorOf(directBooking({ onlineChannel: 'direct_call' }))).toMatch(/Direct Customer → Call/);
  });

  it('keeps free text typed for an "Other" channel', () => {
    expect(fields(directBooking({ onlineChannel: 'WeChat' })).onlineChannel).toBe('WeChat');
  });

  it('needs a lead or a name, and new or existing', () => {
    expect(errorOf(directBooking({ customerName: '', leadId: null }))).toMatch(/lead, or type/);
    expect(fields(directBooking({ customerName: '', leadId: 'l1' })).leadId).toBe('l1');
    expect(errorOf(directBooking({ customerKind: null }))).toMatch(/new or an existing/);
  });

  it('never keeps agency fields on a direct booking', () => {
    const f = fields(directBooking({ agencyId: 'ag1', bringsCustomer: 'yes' }));
    expect(f.agencyId).toBeNull();
    expect(f.bringsCustomer).toBeNull();
  });
});

describe('the meeting', () => {
  it('needs one of the three meeting types', () => {
    expect(errorOf(agencyBooking({ meetingMode: 'showroom' }))).toMatch(/kind of meeting/);
  });

  it('a Project Visit needs 1 to 3 projects', () => {
    expect(errorOf(agencyBooking({ meetingMode: 'project_visit', projectIds: [] }))).toMatch(/at least one project/);
    expect(errorOf(agencyBooking({ meetingMode: 'project_visit', projectIds: ['p1', 'p2', 'p3', 'p4'] }))).toMatch(/at most 3/);
    expect(fields(agencyBooking({ meetingMode: 'project_visit', projectIds: ['p1', 'p1', 'p2'] })).projectIds).toEqual(['p1', 'p2']);
  });

  it('drops projects from any other meeting type', () => {
    expect(fields(agencyBooking({ meetingMode: 'online_meeting', projectIds: ['p1'] })).projectIds).toEqual([]);
  });

  it('needs at least one purpose, from the office-visit list', () => {
    expect(errorOf(agencyBooking({ purposes: [] }))).toMatch(/at least one purpose/);
    expect(errorOf(agencyBooking({ purposes: ['coffee'] }))).toMatch(/Unknown purpose/);
  });
});

describe('the people', () => {
  it('needs a salesperson', () => {
    expect(errorOf(agencyBooking({ saleId: '' }))).toMatch(/salesperson/);
  });

  it('keeps each person once: co-sales never repeat the salesperson or the closer', () => {
    const f = fields(agencyBooking({ saleId: 'u1', closerId: 'u2', coSaleIds: ['u1', 'u2', 'u3', 'u3'] }));
    expect(f.coSaleIds).toEqual(['u3']);
  });

  it('a closer who is also the salesperson is just the salesperson', () => {
    expect(fields(agencyBooking({ saleId: 'u1', closerId: 'u1' })).closerId).toBeNull();
  });

  it('assignees() lists everyone who works it, once each', () => {
    expect(assignees({ saleId: 'u1', closerId: 'u2', coSaleIds: ['u3', 'u1'] })).toEqual(['u1', 'u2', 'u3']);
    expect(assignees({ saleId: 'u1', closerId: null, coSaleIds: [] })).toEqual(['u1']);
  });
});

describe('date and time (Bangkok)', () => {
  const now = new Date('2026-09-21T03:00:00Z'); // 10:00 in Bangkok

  it('turns the Bangkok wall clock into the right instant, one hour long by default', () => {
    const r = parseTimes({ apptDate: '2026-09-21', startTime: '14:30' }, { now });
    if ('error' in r) throw new Error(r.error);
    expect(r.times.startTime.toISOString()).toBe('2026-09-21T07:30:00.000Z');
    expect(r.times.endTime.toISOString()).toBe('2026-09-21T08:30:00.000Z');
    expect(r.times.apptDate.toISOString()).toBe('2026-09-21T00:00:00.000Z');
  });

  it('allows a booking for earlier today (entered late) but not for yesterday', () => {
    expect('times' in parseTimes({ apptDate: '2026-09-21', startTime: '08:00' }, { now })).toBe(true);
    expect(parseTimes({ apptDate: '2026-09-20', startTime: '16:00' }, { now })).toEqual({ error: 'The date is in the past.' });
  });

  it('a postpone must move to a time after now', () => {
    expect(parseTimes({ apptDate: '2026-09-21', startTime: '09:00' }, { now, mustBeFuture: true })).toEqual({ error: 'The new time has to be later than now.' });
    expect('times' in parseTimes({ apptDate: '2026-09-21', startTime: '11:00' }, { now, mustBeFuture: true })).toBe(true);
  });

  it('rejects an end before the start, and malformed values', () => {
    expect(parseTimes({ apptDate: '2026-09-22', startTime: '14:00', endTime: '13:00' }, { now })).toEqual({ error: 'The end time must be after the start time.' });
    expect(parseTimes({ apptDate: '22/09/2026', startTime: '14:00' }, { now })).toEqual({ error: 'Choose the date.' });
    expect(parseTimes({ apptDate: '2026-09-22', startTime: '25:00' }, { now })).toEqual({ error: 'Choose the time.' });
  });
});

describe('reasons, history and state', () => {
  it('a reason is required and trimmed', () => {
    expect(cleanReason('  ', 'cancellation')).toEqual({ error: 'Give a reason for the cancellation.' });
    expect(cleanReason('  Customer is sick ', 'postponement')).toEqual({ reason: 'Customer is sick' });
    expect(cleanReason('x'.repeat(1001), 'cancellation')).toHaveProperty('error');
  });

  it('diff() records only what changed, lists compared regardless of order', () => {
    expect(diff(
      { saleId: 'u1', purposes: ['a', 'b'], notes: null },
      { saleId: 'u2', purposes: ['b', 'a'], notes: undefined },
    )).toEqual({ saleId: ['u1', 'u2'] });
  });

  it('only an upcoming appointment can be edited, postponed, cancelled or marked no-show', () => {
    expect(stateError('pending', 'postpone')).toBeNull();
    expect(stateError('confirmed', 'cancel')).toBeNull();
    expect(stateError('cancelled', 'postpone')).toMatch(/was cancelled, so it cannot be postponed/);
    expect(stateError('no_show', 'edit')).toMatch(/no-show/);
  });

  it('"existing" means the customer already has a Sold Deal', () => {
    expect(defaultCustomerKind(true)).toBe('existing');
    expect(defaultCustomerKind(false)).toBe('new');
  });

  it('every internal account may book except read-only; agency accounts never', () => {
    for (const r of ['sales', 'closer', 'staff', 'marketing', 'hr', 'manager', 'admin', 'super_admin']) expect(canWrite(r)).toBe(true);
    expect(canWrite('read_only')).toBe(false);
    expect(canWrite('agency_user')).toBe(false);
    expect(canWrite(undefined)).toBe(false);
  });
});

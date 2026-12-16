import * as fs from 'fs';
import * as path from 'path';
import { bangkokDayTime, movePatch } from '../../../web/src/utils/officeVisitMove';

/**
 * #25 (owner, 2026-12-15): from the Activity Calendar an office visit should open, be updated, take a
 * comment with an @mention, make a task, and move to another date or time. It was a read-only box with
 * a Close button. Every one of those is the visit's own, reused - so these check what is reused, and
 * the one rule that is new: what a move sends.
 */
const WEB = path.join(__dirname, '..', '..', '..', 'web', 'src');
const read = (...p: string[]) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

describe('what a move sends', () => {
  const OLD_CUSTOMER = { customerPurposes: ['payment', 'defect'] };

  it('the visit: a Bangkok instant, and the purposes with it so the report does not fall back to Checked In', () => {
    expect(movePatch('visit', OLD_CUSTOMER, '2026-12-20', '14:30')).toEqual({
      patch: { visitAt: '2026-12-20T14:30:00+07:00', customerPurposes: ['payment', 'defect'] },
    });
  });

  it('the visit needs a time; the next plan may leave it empty, as on the form', () => {
    expect(movePatch('visit', OLD_CUSTOMER, '2026-12-20', '')).toEqual({ error: 'Choose the new time' });
    expect(movePatch('next_plan', OLD_CUSTOMER, '2026-12-22', '')).toEqual({
      patch: { nextVisitDate: '2026-12-22', nextVisitTime: null, customerPurposes: ['payment', 'defect'] },
    });
    expect(movePatch('next_plan', {}, '2026-12-22', '09:00')).toEqual({
      patch: { nextVisitDate: '2026-12-22', nextVisitTime: '09:00', customerPurposes: [] },
    });
  });

  it('refuses what is not a day or a time instead of sending it', () => {
    expect(movePatch('next_plan', {}, '', '')).toEqual({ error: 'Choose the new date' });
    expect(movePatch('next_plan', {}, '2026-12-22', '25:00')).toEqual({ error: 'The time is not a time of day' });
    expect(movePatch('visit', {}, '22/12/2026', '10:00')).toEqual({ error: 'Choose the new date' });
  });

  it('the boxes start where the visit stands, in Bangkok time', () => {
    expect(bangkokDayTime('2026-12-15T03:00:00.000Z')).toEqual({ date: '2026-12-15', time: '10:00' });
    expect(bangkokDayTime('2026-12-15T20:00:00.000Z')).toEqual({ date: '2026-12-16', time: '03:00' });
    expect(bangkokDayTime(null)).toEqual({ date: '', time: '' });
  });
});

describe('the dialog reuses the visit\'s own pieces', () => {
  const dlg = read('components', 'CalendarOfficeVisitDialog.tsx');
  const page = read('pages', 'AppointmentPage.tsx');

  it('comments with @mention, and a message that becomes a task: the visit\'s record chat', () => {
    expect(dlg).toContain('<RecordChat type="office_visit" id={v.id} maxHeight={320} />');
  });

  it('update: the Office Visit form itself, for whoever may change the visit', () => {
    expect(dlg).toContain('const canEdit = !!v && canEditOfficeVisit(user, v);');
    expect(dlg).toContain("{canEdit && <Button variant=\"outlined\" onClick={() => setEditFor(v)}>Edit</Button>}");
    expect(dlg).toContain('<OfficeVisitDialog');
    expect(dlg).toContain('editFor={editFor}');
  });

  it('create a task: on the agency, the customer or the deal, and open the visit on its own page', () => {
    expect(dlg).toContain('<RecordActions r={{');
    expect(dlg).toContain("link: `/office-visits?open=${encodeURIComponent(v.id)}`, openLabel: 'Open in Office Visits',");
    expect(dlg).toContain('agencyId: v.agencyId, agencyName: v.agencyName, leadId: v.leadId, customerName: v.customerName, dealId: v.bookingId,');
  });

  it('move: through the visit\'s own edit route, only for whoever may change it', () => {
    expect(dlg).toContain('const saved = await officeVisitsApi.update(v.id, out.patch);');
    expect(dlg).toContain('const out = movePatch(what, v, date, time);');
    const move = dlg.slice(dlg.indexOf('{canEdit && ('), dlg.indexOf('<RecordChat'));
    expect(move).toContain('Move date or time');
  });

  it('the calendar opens it, and a next-plan entry opens it on the next plan', () => {
    expect(page).toContain('<CalendarOfficeVisitDialog visit={ovDetail} from={ovOpenedFrom} onClose={() => setOvDetail(null)}');
    expect(page).toContain("case 'next_plan': openOfficeVisit(ev.visitId ?? ev.id, 'next_plan'); break;");
    expect(page).toContain("case 'office_visit': openOfficeVisit(ev.id); break;");
    // the read-only box with only a Close button is gone
    expect(page).not.toContain('OFFICE VISIT DETAIL (Walk-in / customer visits office)');
  });

  it('after a move or an edit the calendar and the Overview read again', () => {
    expect(page).toContain('onChanged={() => { fetchEvents(); fetchDashboard(); }} />');
  });
});

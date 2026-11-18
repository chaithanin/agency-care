import { readFileSync } from 'fs';
import { join } from 'path';
import { hiddenUnitProblem } from '../../../web/src/utils/bookingUnit';

/**
 * Two screens that left a person stuck (review of 2026-11-18, findings 7 and 8).
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

describe('a unit the New Booking form holds but does not show', () => {
  const base = { unitId: 'u1', unitProject: 'LOVEIT', listLoaded: true, availableIds: ['u1', 'u2'], room: 'B102' };

  it('nothing to say when no unit is chosen, or the chosen one is in the list on screen', () => {
    expect(hiddenUnitProblem({ ...base, unitId: '' })).toBe('');
    expect(hiddenUnitProblem({ ...base, unitId: null })).toBe('');
    expect(hiddenUnitProblem(base)).toBe('');
  });

  it('a restored draft: the unit is held but no project is selected above it', () => {
    expect(hiddenUnitProblem({ ...base, unitProject: '', listLoaded: false }))
      .toBe('Room B102 is chosen for this booking but its project is not selected above. Choose the project to see it, or clear it.');
  });

  it('taken since, or from another project: it is not in the list for the project shown', () => {
    expect(hiddenUnitProblem({ ...base, availableIds: ['u2'] }))
      .toBe('Room B102 is chosen for this booking but is no longer available in LOVEIT. Choose another unit, or clear it.');
  });

  it('nothing is concluded while the list for the project is still loading', () => {
    expect(hiddenUnitProblem({ ...base, availableIds: [], listLoaded: false })).toBe('');
  });

  it('says "a room" when the room number is not known', () => {
    expect(hiddenUnitProblem({ ...base, room: '', availableIds: [] })).toMatch(/^A room is chosen/);
  });

  describe('the page', () => {
    const page = WEB('pages', 'BookingPage.tsx');

    it('shows the chosen unit in the picker - it was uncontrolled, so a restored or refused unit showed nothing', () => {
      expect(page).toContain('value={availUnits.find((u) => u.id === form.unitId) ?? null}');
    });

    it('restoring a draft selects the project its unit belongs to', () => {
      expect(page).toContain('if (draft.saved.unitId && draft.saved.projectName) setUnitProject(draft.saved.projectName);');
    });

    it('says which unit is hidden, and clearing it clears the room number too - not a booking for the taken room as text', () => {
      expect(page).toContain('{hiddenUnit && (');
      expect(page).toContain("onClick={() => setForm((f) => ({ ...f, unitId: '', unit: '' }))}>Clear it</Button>");
    });

    it('only concludes once the list for the selected project has arrived', () => {
      expect(page).toContain('setAvailLoaded(false);');
      expect(page).toContain('.then((r) => { setAvailUnits(r.data); setAvailLoaded(true); })');
    });
  });
});

describe('opening a material request again after Edit, then Cancel', () => {
  const panel = WEB('pages', 'MaterialRequestsPanel.tsx');

  it('Edit leaves the request\'s address, so clicking its row is a change of address that opens it', () => {
    expect(panel).toContain("onEdit={() => { setEditing(detail); setDetail(null); setFormOpen(true); nav(pathForTab('materials')); }}");
  });

  it('a request that failed to open leaves its address too, so another click tries again', () => {
    expect(panel).toContain("toast.error(errMsg(e)); nav(pathForTab('materials'));");
  });

  it('a row opens the request by its address, which is what the effect listens to', () => {
    expect(panel).toContain("onClick={() => nav(pathForRequest('materials', r.id))}");
    expect(panel).toContain('useEffect(() => { if (routeId) openDetail(routeId); }, [routeId]);');
  });
});

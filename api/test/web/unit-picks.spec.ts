import { readFileSync } from 'fs';
import { join } from 'path';
import {
  PickableUnit, chosenUnits, holdSummary, knownUnits, nextUnitIds, optionsFor, pickProblem, unitLabel,
} from '../../../web/src/utils/unitPicks';
import { addedPicks, pickState } from '../../src/deals/unit-link.rules';
import { unitBlockedBy } from '../../src/deals/sold-deal.rules';
import { DealsService } from '../../src/deals/deals.service';

/**
 * The unit picker keeps every pick (review of #334, 2026-11-17).
 *
 * Two faults, one cause - the picker stored only what it could draw:
 *
 *   1. It drew the units of the project on screen. A deal with A-1204 in project X, opened on
 *      project Y to add B-301, was saved with B-301 alone. A-1204 left the deal, and was released
 *      if the deal had been holding it.
 *   2. A unit picked early and later taken by another deal could not be drawn (the list is "what
 *      this deal may take"), so it could not be removed - and the server refused EVERY save of
 *      that deal while it was there, a changed note included.
 */

const u = (id: string, over: Partial<PickableUnit> = {}): PickableUnit =>
  ({ id, room: id.toUpperCase(), status: 'available', project: 'X', ...over });

describe('a pick in another project survives a change made on this one', () => {
  // The deal lists A (project X). The selector is on project Y, which offers B and C.
  const picked = [u('a', { project: 'X', state: 'free' })];
  const listedY = [u('b', { project: 'Y' }), u('c', { project: 'Y' })];
  const known = knownUnits(picked, listedY);

  it('the pick is drawn although project Y does not list it', () => {
    expect(chosenUnits(['a'], known).map((x) => x.id)).toEqual(['a']);
  });

  it('adding B keeps A', () => {
    // The Autocomplete shows [A]; the person adds B; it hands back [A, B].
    expect(nextUnitIds(['a'], [u('a'), u('b')], known)).toEqual(['a', 'b']);
  });

  it('and the options include A, so the control can show it as chosen', () => {
    expect(optionsFor(listedY, chosenUnits(['a'], known)).map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('the person can still remove it - nothing is kept against their will', () => {
    expect(nextUnitIds(['a', 'b'], [u('b')], known)).toEqual(['b']);
  });

  it('its chip says which project it is in, because it is not the one on screen', () => {
    expect(unitLabel(picked[0], 'Y')).toBe('A — X');
    // Control: on its own project the name is just the name.
    expect(unitLabel(picked[0], 'X')).toBe('A');
  });
});

describe('an id that could not be drawn is never dropped', () => {
  it('nothing known yet (still loading, or the fetch failed): the list is kept as it is', () => {
    const empty = knownUnits([], []);
    expect(chosenUnits(['a', 'b'], empty)).toEqual([]);
    // The control shows nothing chosen; the person adds C. A and B were never shown, so they
    // cannot have been removed.
    expect(nextUnitIds(['a', 'b'], [u('c')], empty)).toEqual(['c', 'a', 'b']);
  });

  it('with everything known, exactly what the control shows is stored', () => {
    const known = knownUnits([u('a'), u('b')], []);
    expect(nextUnitIds(['a', 'b'], [u('a')], known)).toEqual(['a']);
    expect(nextUnitIds(['a', 'b'], [], known)).toEqual([]);
  });

  it('the same unit is never stored twice', () => {
    const known = knownUnits([u('a')], [u('a')]);
    expect(nextUnitIds(['a'], [u('a'), u('a')], known)).toEqual(['a']);
  });

  it('the deal\'s own account of a unit wins over the project list\'s', () => {
    const known = knownUnits([u('a', { state: 'taken' })], [u('a', { priceTC: 5_000_000 })]);
    expect(known.get('a')).toMatchObject({ state: 'taken', priceTC: 5_000_000 });
  });
});

describe('what has become of a pick', () => {
  it('held, free, taken, gone', () => {
    expect(pickState({ id: 'a', status: 'reserved', bookingId: 'd1' }, 'd1')).toBe('held');
    expect(pickState({ id: 'a', status: 'available', bookingId: null }, 'd1')).toBe('free');
    expect(pickState({ id: 'a', status: 'reserved', bookingId: 'other' }, 'd1')).toBe('taken');
    expect(pickState({ id: 'a', status: 'sold', bookingId: null }, 'd1')).toBe('taken');
    expect(pickState(null, 'd1')).toBe('gone');
    expect(pickState(undefined, 'd1')).toBe('gone');
  });

  it('agrees with the rule that refuses a NEW pick, in both directions', () => {
    // If these diverged the picker would call a unit fine that the save refuses, or mark one
    // taken that the save would accept.
    for (const unit of [
      { id: 'a', status: 'available', bookingId: null },
      { id: 'a', status: 'booked', bookingId: null },
      { id: 'a', status: 'reserved', bookingId: 'other' },
      { id: 'a', status: 'available', bookingId: 'other' },
    ]) {
      expect(pickState(unit, 'd1') === 'taken').toBe(unitBlockedBy(unit, 'd1') !== null);
    }
  });

  it('the chip says so, and says nothing about a unit that is fine', () => {
    expect(pickProblem(u('a', { state: 'taken' }))).toMatch(/taken by another deal/);
    expect(pickProblem(u('a', { state: 'gone' }))).toMatch(/no longer exists/);
    expect(pickProblem(u('a', { state: 'held' }))).toBeNull();
    expect(pickProblem(u('a', { state: 'free' }))).toBeNull();
    expect(pickProblem(u('a'))).toBeNull(); // freshly chosen from the list: no state yet
  });
});

describe('"Held for this deal" is said only when it is true', () => {
  it('below the holding stage nothing is claimed', () => {
    expect(holdSummary(false, [u('a', { state: 'free' })])).toEqual({ ok: true, text: expect.stringMatching(/held once the deal reaches/) });
  });

  it('at the holding stage with every pick held', () => {
    expect(holdSummary(true, [u('a', { state: 'held' })]).ok).toBe(true);
  });

  it('at the holding stage with a pick it never got', () => {
    // The chip used to be drawn from the stage alone. Another deal reached Holding first; this
    // one sat there saying "Held for this deal" while holding nothing.
    const s = holdSummary(true, [u('a', { state: 'held' }), u('b', { state: 'taken' })]);
    expect(s.ok).toBe(false);
    expect(s.text).toMatch(/^1 of the units below is NOT held/);
    expect(holdSummary(true, [u('a', { state: 'taken' }), u('b', { state: 'free' })]).text).toMatch(/^2 of the units below are NOT held/);
  });

  it('a unit chosen a moment ago, not saved yet, is not called a failure', () => {
    // No state: the server has not been asked about it. Saying "not held" before the save that
    // would hold it would be a false alarm on every new pick.
    expect(holdSummary(true, [u('a', { state: 'held' }), u('b')]).ok).toBe(true);
  });
});

describe('a save is asked only about what it adds', () => {
  it('the picks that are new', () => {
    expect(addedPicks(['a', 'b', 'c'], ['a', 'b'])).toEqual(['c']);
    expect(addedPicks(['a'], ['a', 'b'])).toEqual([]);     // a removal adds nothing
    expect(addedPicks(['a'], [])).toEqual(['a']);
    expect(addedPicks(['a'], null)).toEqual(['a']);
    expect(addedPicks([], ['a'])).toEqual([]);
  });

  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'deals', 'deals.service.ts'), 'utf8');

  it('the service validates `added`, not the whole list', () => {
    // The dialog sends the whole list on every save. Validating all of it meant a unit another
    // deal had since taken made a note impossible to edit.
    expect(SRC).toContain('const added = addedPicks(picked, before.unitIds);');
    expect(SRC).toContain('where: { id: { in: added } }, select: { id: true, status: true, bookingId: true, room: true },');
    expect(SRC).not.toContain('where: { id: { in: picked } }, select: { id: true, status: true, bookingId: true, room: true },');
    expect(SRC).toContain('const missing = added.filter(');
    // and the list that is stored is still the whole list
    expect(SRC).toContain("set('unitIds', picked);");
  });
});

describe('the units endpoint answers for the deal\'s whole list', () => {
  type Row = Record<string, any>;
  const UNITS: Row[] = [
    { id: 'a', project: 'X', room: 'A-1204', status: 'reserved', bookingId: 'other-deal' },
    { id: 'b', project: 'Y', room: 'B-301', status: 'available', bookingId: null },
    { id: 'c', project: 'Y', room: 'B-302', status: 'reserved', bookingId: 'd1' },
    { id: 'd', project: 'Y', room: 'B-303', status: 'available', bookingId: null },
  ];

  function make(deal: Row) {
    const prisma = {
      booking: { findUnique: async () => deal },
      unit: {
        findMany: async ({ where }: { where: Row }) => {
          if (where.id?.in) return UNITS.filter((x) => where.id.in.includes(x.id));
          return UNITS.filter((x) => x.project === where.project && (x.status === 'available' || x.bookingId === 'd1'));
        },
      },
    };
    const service = new DealsService(
      prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
      {} as never, {} as never, undefined, undefined, undefined,
    );
    return service;
  }
  const admin = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;
  const deal = (over: Row = {}) => ({ id: 'd1', deletedAt: null, projectName: 'Y', interestedProjects: [], unitIds: ['a', 'c', 'zz'], ...over });

  it('every listed unit comes back with its state, whichever project is asked for', async () => {
    const res = await make(deal()).unitOptions(admin, 'd1');
    expect(res.project).toBe('Y');
    expect(res.picked.map((p: Row) => [p.id, p.state])).toEqual([['a', 'taken'], ['c', 'held'], ['zz', 'gone']]);
    // A is in project X and held by another deal: absent from what the deal MAY take...
    expect(res.units.map((x: Row) => x.id).sort()).toEqual(['b', 'c', 'd']);
    // ...and present in what the deal HAS, which is what lets the picker show and remove it.
    expect(res.picked[0]).toMatchObject({ id: 'a', project: 'X', room: 'A-1204' });
  });

  it('a deal with no project still gets its own list back', async () => {
    const res = await make(deal({ projectName: null, unitIds: ['a'] })).unitOptions(admin, 'd1');
    expect(res.units).toEqual([]);
    expect(res.picked.map((p: Row) => p.id)).toEqual(['a']);
  });

  it('a deal that lists nothing asks nothing extra', async () => {
    const res = await make(deal({ unitIds: [] })).unitOptions(admin, 'd1');
    expect(res.picked).toEqual([]);
  });
});

describe('the picker component uses the rules rather than its own copy', () => {
  const PICKER = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'DealUnitsPicker.tsx'), 'utf8');
  const code = PICKER.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');

  it('stores through nextUnitIds, never the bare list the control hands back', () => {
    expect(code).toContain('onChange={(_, next) => onChange(nextUnitIds(value, next, known))}');
    expect(code).not.toContain('onChange(next.map((u) => u.id))');
  });

  it('draws from everything known, not from the project on screen', () => {
    expect(code).toContain('const chosen = chosenUnits(value, known);');
    expect(code).not.toContain('units.filter((u) => value.includes(u.id))');
    expect(code).toContain('options={optionsFor(units, chosen)}');
  });

  it('remembers what earlier projects listed, and forgets it for a different deal', () => {
    expect(code).toContain('for (const u of listed) seen.current.set(u.id, u);');
    expect(code).toContain('useEffect(() => { seen.current = new Map(); load(); }, [load]);');
  });

  it('takes the deal\'s own list from the server', () => {
    expect(code).toContain('setPicked(r.data?.picked ?? []);');
  });

  it('the hold chip is drawn from the summary, not from the stage alone', () => {
    expect(code).toContain('const summary = holdSummary(held, chosen);');
    expect(code).toContain("label={!held ? 'Not held yet' : summary.ok ? 'Held for this deal' : 'Not all held'}");
  });
});

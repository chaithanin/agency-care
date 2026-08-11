import { stripSystemFields, SYSTEM_FIELDS } from '../../src/common/sanitize';

describe('stripSystemFields — mass-assignment guard', () => {
  it('removes every system-managed field', () => {
    const dirty: Record<string, any> = { agencyName: 'A', notes: 'ok' };
    for (const f of SYSTEM_FIELDS) dirty[f] = 'HACK';
    const clean = stripSystemFields(dirty);
    expect(clean).toEqual({ agencyName: 'A', notes: 'ok' });
    for (const f of SYSTEM_FIELDS) expect(clean).not.toHaveProperty(f);
  });

  it('keeps legitimate fields untouched', () => {
    expect(stripSystemFields({ name: 'x', phone: '123', status: 'new' }))
      .toEqual({ name: 'x', phone: '123', status: 'new' });
  });

  it('strips caller-supplied extra fields (ownership)', () => {
    const out = stripSystemFields({ name: 'x', recordedById: 'attacker', assignedToId: 'e9' }, ['recordedById', 'assignedToId']);
    expect(out).toEqual({ name: 'x' });
  });

  it('does not mutate the original object', () => {
    const src = { id: 'keep-me', name: 'x' };
    stripSystemFields(src);
    expect(src).toHaveProperty('id', 'keep-me');
  });

  it('returns non-object input unchanged', () => {
    expect(stripSystemFields(null as any)).toBeNull();
    expect(stripSystemFields(undefined as any)).toBeUndefined();
  });
});

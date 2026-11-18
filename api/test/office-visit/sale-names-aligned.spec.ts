import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignedSaleNames } from '../../src/office-visit/office-visit.service';

/**
 * An office visit's salespeople: one name per id, in the id's position (2026-11-18).
 *
 * The names used to drop any id that resolved to nobody (a deleted login). Three screens pair the
 * two lists by position - the edit form, the reports tab, CRM 360 - so one missing name shifted
 * every later name onto the wrong person, and with staff faces, onto the wrong face.
 */
const names = new Map([['u1', 'Anna'], ['u3', 'Cat']]);

describe('sale names line up with sale ids', () => {
  it('an id that resolves to nobody keeps its place', () => {
    expect(alignedSaleNames({ saleIds: ['u1', 'u2-deleted', 'u3'] }, names)).toEqual(['Anna', 'Unknown user', 'Cat']);
  });

  it('same length as the ids, always - the pairing the screens rely on', () => {
    const ids = ['u3', 'gone', 'u1', 'gone2'];
    const out = alignedSaleNames({ saleIds: ids }, names);
    expect(out).toHaveLength(ids.length);
    expect(out[2]).toBe('Anna');
  });

  it('an old visit with one sale and no list still names it', () => {
    expect(alignedSaleNames({ saleIds: [], saleId: 'u3' }, names)).toEqual(['Cat']);
    expect(alignedSaleNames({ saleId: null }, names)).toEqual([]);
  });

  it('the rows are built with it', () => {
    const src = readFileSync(join(__dirname, '../../src/office-visit/office-visit.service.ts'), 'utf8');
    expect(src).toContain('saleNames: alignedSaleNames(r, uMap),');
  });
});

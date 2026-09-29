import { buildShortNames, firstName, shortName } from '../../../web/src/utils/shortNames';

// Deal cards show first names instead of initials (owner, 2026-09-29). These pin down what a person's
// short name is, and that two different people on one board never end up with the same short name.

describe('first name', () => {
  it('is the first word of the name', () => {
    expect(firstName('Nick Smith')).toBe('Nick');
    expect(firstName('Bowie')).toBe('Bowie');
  });

  it('skips a title typed in front', () => {
    expect(firstName('Mr. Nick Smith')).toBe('Nick');
    expect(firstName('Khun Lennie')).toBe('Lennie');
    expect(firstName('K. Ivan')).toBe('Ivan');
  });

  it('ignores a tag in brackets', () => {
    expect(firstName('Osman (Online)')).toBe('Osman');
    expect(firstName('(Online) Osman')).toBe('Osman');
  });

  it('keeps Thai names whole', () => {
    expect(firstName('สมชาย ใจดี')).toBe('สมชาย');
    expect(firstName('สมศรี ใจดี')).toBe('สมศรี'); // ends in a vowel mark — must not be trimmed
    expect(firstName('นายสมศักดิ์')).toBe('นายสมศักดิ์');
  });

  it('never returns nothing', () => {
    expect(firstName('')).toBe('?');
    expect(firstName(null)).toBe('?');
    expect(firstName('Mr.')).toBe('Mr.'); // a title alone is still better than a blank
  });
});

describe('short names across one board', () => {
  it('uses the first name alone when nobody else shares it', () => {
    const m = buildShortNames(['Nick Smith', 'Bowie Tan', 'Ivan']);
    expect(m.get('Nick Smith')).toBe('Nick');
    expect(m.get('Bowie Tan')).toBe('Bowie');
    expect(m.get('Ivan')).toBe('Ivan');
  });

  it('adds the last initial when two people share a first name', () => {
    const m = buildShortNames(['Nick Smith', 'Nick Porter']);
    expect(m.get('Nick Smith')).toBe('Nick S.');
    expect(m.get('Nick Porter')).toBe('Nick P.');
  });

  it('uses the whole last name when even the initials match', () => {
    const m = buildShortNames(['Nick Smith', 'Nick Stone']);
    expect(m.get('Nick Smith')).toBe('Nick Smith');
    expect(m.get('Nick Stone')).toBe('Nick Stone');
  });

  it('first names match regardless of capitals', () => {
    const m = buildShortNames(['nick smith', 'Nick Porter']);
    expect(m.get('nick smith')).toBe('nick S.');
    expect(m.get('Nick Porter')).toBe('Nick P.');
  });

  it('the same person listed twice is one person, not a clash', () => {
    const m = buildShortNames(['Nick Smith', 'Nick Smith ', 'Nick Smith']);
    expect(m.get('Nick Smith')).toBe('Nick');
  });

  it('a one-word name keeps its name when someone else shares it', () => {
    const m = buildShortNames(['Nick', 'Nick Smith']);
    expect(m.get('Nick')).toBe('Nick');
    expect(m.get('Nick Smith')).toBe('Nick S.');
  });

  it('every different person on the board gets a different short name', () => {
    const people = ['Nick Smith', 'Nick Stone', 'Nick Porter', 'Ivan Lee', 'Ivan', 'Bowie', 'Mr. Tom Hart', 'Tom Ng'];
    const m = buildShortNames(people);
    expect(new Set(people.map((p) => m.get(p))).size).toBe(people.length);
  });

  it('empty names are ignored', () => {
    const m = buildShortNames(['', null, undefined, 'Bowie']);
    expect([...m.keys()]).toEqual(['Bowie']);
  });
});

describe('looking one up', () => {
  it('uses the board lookup when the person is on it', () => {
    const m = buildShortNames(['Nick Smith', 'Nick Porter']);
    expect(shortName(m, 'Nick Smith')).toBe('Nick S.');
    expect(shortName(m, '  Nick Smith ')).toBe('Nick S.');
  });

  it('falls back to the first name for someone not on it', () => {
    expect(shortName(new Map(), 'Lennie Wong')).toBe('Lennie');
    expect(shortName(undefined, 'Lennie Wong')).toBe('Lennie');
  });
});

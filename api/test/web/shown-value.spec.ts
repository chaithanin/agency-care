import { readFileSync } from 'fs';
import { join } from 'path';
import { joinShown, shown, withoutEmptyFields } from '../../../web/src/utils/shownValue';
import { withoutEmptyFields as serverWithoutEmptyFields } from '../../src/home/feed-facts.rules';

/**
 * A value that says nothing is shown as nothing (owner, 2026-12-29, with a phone screenshot of the
 * Online Leads list that read "null · null", "Interested in null", a line of only "null", and the note
 * "From respond.io AI Agent. Buyer type: null. respond.io contact id: 612819760").
 */
describe('shown: a value, or nothing', () => {
  it('"null", "undefined" and a blank are nothing, whatever their case or spaces', () => {
    for (const nothing of ['null', 'NULL', ' Null ', 'undefined', 'Undefined', '', '   ', null, undefined]) {
      expect([nothing, shown(nothing)]).toEqual([nothing, null]);
    }
  });
  it('a value is kept, trimmed', () => {
    expect(shown(' 081 234 5678 ')).toBe('081 234 5678');
    expect(shown('City Garden Olympus Condominium')).toBe('City Garden Olympus Condominium');
  });
  it('NEGATIVE - a word that only holds "null", and what a person may type on purpose, are values', () => {
    for (const value of ['Nullarbor', 'null island', 'nil', '-', 'N/A', 'none', '0']) expect(shown(value)).toBe(value);
  });
});

describe('joinShown: the values that say something, each once', () => {
  it('the screenshot\'s "null · null" is nothing at all', () => {
    expect(joinShown(['null', 'null'])).toBe('');
    expect(joinShown([null, undefined, ' '])).toBe('');
  });
  it('keeps the order, drops the repeats, and takes a separator', () => {
    expect(joinShown(['081 234 5678', 'null', 'nina@mail.com'])).toBe('081 234 5678 · nina@mail.com');
    expect(joinShown(['respond.io', 'respond.io', 'Form A'])).toBe('respond.io · Form A');
    expect(joinShown(['a', 'b'], ', ')).toBe('a, b');
  });
});

describe('withoutEmptyFields: a note without its empty fields', () => {
  const NOTE = 'From respond.io AI Agent. Buyer type: null. respond.io contact id: 612819760';

  it('the screenshot\'s note loses "Buyer type: null." and keeps the rest as written', () => {
    expect(withoutEmptyFields(NOTE)).toBe('From respond.io AI Agent. respond.io contact id: 612819760');
  });
  it('the same as the server\'s rule for this note (api/src/home/feed-facts.rules.ts)', () => {
    expect(withoutEmptyFields(NOTE)).toBe(serverWithoutEmptyFields(NOTE));
  });
  it('undefined, an empty value and a line of its own go too; a line with a value stays', () => {
    expect(withoutEmptyFields('Budget: undefined.\nProject: Unio\nUnit type: null\nRoom: .')).toBe('Project: Unio');
    expect(withoutEmptyFields('Buyer type: NULL; Budget: 5 MB')).toBe('Budget: 5 MB');
  });
  it('NEGATIVE - a number with a point, a label with its text below, plain words and a typed "N/A" are not cut', () => {
    expect(withoutEmptyFields('Price: 1.5 million. Buyer: Ivan.')).toBe('Price: 1.5 million. Buyer: Ivan.');
    expect(withoutEmptyFields('Details:\nWants a sea view')).toBe('Details:\nWants a sea view');
    expect(withoutEmptyFields('Called, no answer')).toBe('Called, no answer');
    // a seller may write these on purpose; the card cannot tell their words from a template's
    expect(withoutEmptyFields('Budget: none.')).toBe('Budget: none.');
    expect(withoutEmptyFields('Unit type: N/A')).toBe('Unit type: N/A');
  });
  it('nothing is nothing', () => {
    for (const t of [null, undefined, '', '  ', 'Buyer type: null.']) expect(withoutEmptyFields(t)).toBe('');
  });
  it('the text is split without a look-behind, which an iPhone before iOS 16.4 cannot read', () => {
    const src = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'utils', 'shownValue.ts'), 'utf8');
    expect(src).not.toMatch(/\(\?<[=!]/);
    expect(src).not.toMatch(/^import /m); // nothing to load, so a test can read it directly
  });
});

import {
  tagKey, tagLabel, validateTag, normaliseColor, canonicalise, tagsMatching, appliesTo,
  SEED_TAGS, DEFAULT_TAG_COLOR, MAX_TAG_LENGTH,
} from './tag.rules';

/**
 * Leads and deals each already carried tags — `customer_leads.tags` written through an Autocomplete
 * with `options={[]}` (no suggestions at all) and `bookings.labels` drawn with five hard-coded
 * colours — in two arrays with no shared list. Nothing stopped "Walk-in", "walk in " and "WALK IN"
 * from becoming three tags on the same board.
 */

describe('two spellings of one tag', () => {
  it('ignores capitalisation and extra spaces', () => {
    expect(tagKey('Walk-in')).toBe(tagKey(' walk-in '));
    expect(tagKey('WALK  IN')).toBe(tagKey('walk in'));
  });

  it('keeps the spelling an administrator typed as the label', () => {
    expect(tagLabel('  Walk-in  ')).toBe('Walk-in');
    expect(tagLabel('High   Value')).toBe('High Value');
  });

  it('treats a name that is only whitespace as no name', () => {
    expect(tagKey('   ')).toBe('');
    expect(validateTag({ label: '   ' })).toMatchObject({ ok: false });
  });
});

describe('what may become a tag', () => {
  it('accepts an ordinary name and folds it to a key', () => {
    const r = validateTag({ label: ' Walk-in ', color: '#f9a825', scope: 'lead' });
    expect(r).toMatchObject({ ok: true, tag: { key: 'walk-in', label: 'Walk-in', color: '#F9A825', scope: 'lead' } });
  });

  it('refuses a comma, which would break every comma-separated filter', () => {
    // the tag filters pass their selection as `?tags=a,b` — a comma inside a name splits it in two
    expect(validateTag({ label: 'VIP, Investor' })).toMatchObject({ ok: false });
  });

  it('refuses a name longer than the limit', () => {
    expect(validateTag({ label: 'x'.repeat(MAX_TAG_LENGTH + 1) })).toMatchObject({ ok: false });
    expect(validateTag({ label: 'x'.repeat(MAX_TAG_LENGTH) })).toMatchObject({ ok: true });
  });

  it('refuses a scope that is not one of the three', () => {
    expect(validateTag({ label: 'VIP', scope: 'everything' })).toMatchObject({ ok: false });
  });

  it('defaults to being offered on both leads and deals', () => {
    expect(validateTag({ label: 'VIP' })).toMatchObject({ ok: true, tag: { scope: 'both' } });
  });
});

describe('colours', () => {
  it('normalises any hex spelling to six upper-case digits', () => {
    expect(normaliseColor('#abc')).toBe('#AABBCC');
    expect(normaliseColor('1e88e5')).toBe('#1E88E5');
  });

  it('falls back to the default when none was given', () => {
    expect(normaliseColor('')).toBe(DEFAULT_TAG_COLOR);
    expect(normaliseColor(null)).toBe(DEFAULT_TAG_COLOR);
  });

  it('rejects something that is not a colour', () => {
    expect(normaliseColor('red')).toBeNull();
    expect(normaliseColor('#12345')).toBeNull();
    expect(validateTag({ label: 'VIP', color: 'red' })).toMatchObject({ ok: false });
  });
});

describe('which records a tag is offered on', () => {
  it('both means both', () => {
    expect(appliesTo('both', 'lead')).toBe(true);
    expect(appliesTo('both', 'deal')).toBe(true);
  });

  it('a lead tag is not offered on a deal', () => {
    expect(appliesTo('lead', 'deal')).toBe(false);
    expect(appliesTo('deal', 'lead')).toBe(false);
  });
});

describe('what gets stored on a record', () => {
  const known = [{ key: 'walk-in', label: 'Walk-in' }, { key: 'vip', label: 'VIP' }];

  it('rewrites a typed name to the canonical spelling', () => {
    expect(canonicalise([' walk in ', 'vip'], [{ key: 'walk in', label: 'Walk-in' }, ...known]))
      .toEqual(['Walk-in', 'VIP']);
  });

  it('cannot store the same tag twice in two cases', () => {
    expect(canonicalise(['VIP', 'vip', ' Vip '], known)).toEqual(['VIP']);
  });

  it('keeps a name that has no definition rather than dropping it', () => {
    // the register is a vocabulary, not a whitelist — silently discarding what somebody typed is
    // worse than an untidy tag, and the Tags page offers to adopt it
    expect(canonicalise(['Hot lead'], known)).toEqual(['Hot lead']);
  });

  it('drops blanks and anything over the length limit', () => {
    expect(canonicalise(['', '   ', 'x'.repeat(MAX_TAG_LENGTH + 1), 'VIP'], known)).toEqual(['VIP']);
  });

  it('survives a value that is not a list at all', () => {
    expect(canonicalise(undefined, known)).toEqual([]);
    expect(canonicalise('VIP', known)).toEqual([]);
  });
});

describe('what a search term matches', () => {
  const known = [
    { key: 'facebook', label: 'Facebook' },
    { key: 'walk-in', label: 'Walk-in' },
    { key: 'vip', label: 'VIP' },
  ];

  it('matches part of a tag name', () => {
    expect(tagsMatching('face', known)).toEqual(['Facebook']);
    expect(tagsMatching('walk', known)).toEqual(['Walk-in']);
  });

  it('ignores capitalisation', () => {
    expect(tagsMatching('vip', known)).toEqual(['VIP']);
    expect(tagsMatching('VIP', known)).toEqual(['VIP']);
  });

  it('matches nothing for an empty term, rather than everything', () => {
    // an empty search must not suddenly tag-filter the whole list
    expect(tagsMatching('', known)).toEqual([]);
    expect(tagsMatching('   ', known)).toEqual([]);
  });

  it('can match more than one tag', () => {
    expect(tagsMatching('a', known).sort()).toEqual(['Facebook', 'Walk-in']);
  });
});

describe('the tags every installation starts with', () => {
  it('includes the eight the owner asked for', () => {
    const labels = SEED_TAGS.map((t) => t.label);
    for (const want of ['Online', 'Agency', 'Facebook', 'LINE', 'Walk-in', 'Referral', 'VIP', 'Investor']) {
      expect(labels).toContain(want);
    }
  });

  it('keeps the deal labels that already existed, at the colours the board already drew', () => {
    // DealsPage.tsx had LABEL_COLOR = { FQ: '#7C3AED', TC: '#14B8A6', TQ: '#EC4899', FO: '#F59E0B', TO: '#3B82F6' }
    const byLabel = new Map(SEED_TAGS.map((t) => [t.label, t]));
    expect(byLabel.get('FQ')).toMatchObject({ color: '#7C3AED', scope: 'deal' });
    expect(byLabel.get('TC')).toMatchObject({ color: '#14B8A6', scope: 'deal' });
    expect(byLabel.get('TQ')).toMatchObject({ color: '#EC4899', scope: 'deal' });
    expect(byLabel.get('FO')).toMatchObject({ color: '#F59E0B', scope: 'deal' });
    expect(byLabel.get('TO')).toMatchObject({ color: '#3B82F6', scope: 'deal' });
  });

  it('has a unique key for every seed, and each key is the fold of its label', () => {
    const keys = SEED_TAGS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of SEED_TAGS) expect(t.key).toBe(tagKey(t.label));
  });

  it('passes its own validation', () => {
    for (const t of SEED_TAGS) expect(validateTag(t)).toMatchObject({ ok: true });
  });
});

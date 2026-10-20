/**
 * Mapping imported seller names to our own people (owner, 2026-10-16).
 *
 * Imported sales carry the seller as free text. The old rule took the FIRST token of the name and
 * the FIRST user who shared it, which produced two faults worth a test each:
 *
 *   · a name matching nobody left the deal with no seller, and the name survived only inside a
 *     note — so the money sat under nobody and could not be fixed without a re-import;
 *   · two people called Anna meant the first Anna in the table silently took the other's sales.
 *     That is the expensive one: nothing looks broken, and somebody's figure is wrong.
 *
 * So the order of the rule is the thing being tested: an administrator's mapping, then an exact
 * full name, then a UNIQUE first name, and ambiguity is REPORTED rather than guessed.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  MATCH_REASON, buildCandidateIndex, firstTokenOf, linkKeyOf, nicknameOf, normalizeSellerName,
  resolveSeller, unmatchedNames,
} from '../../src/deals/seller-link.rules';
import { SELLER_LINK_ROLES } from '../../src/deals/seller-link.service';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const SERVICE = SRC('deals', 'seller-link.service.ts');
const DEALS = SRC('deals', 'deals.service.ts');
const CONTROLLER = SRC('deals', 'deals.controller.ts');
const MIGRATION = SRC('prisma', 'prisma.service.ts');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
const PAGE = WEB('pages', 'SellerMappingPage.tsx');
const SETTINGS = WEB('pages', 'SettingsPage.tsx');
const APP = WEB('App.tsx');
const ONEREPORT = WEB('pages', 'OneReportTab.tsx');
const MANGO_RULES = SRC('integrations', 'mango-re', 'mango-sales.rules.ts');

const PEOPLE = [
  { id: 'u-anna', name: 'Anna Wong' },
  { id: 'u-anna2', name: 'Anna Petrova' },
  { id: 'u-ben', name: 'Ben' },
  { id: 'u-som', name: 'Som Chai' },
];
const index = buildCandidateIndex(PEOPLE);

describe('what counts as the same name', () => {
  it('ignores case, spacing and zero-width junk from a spreadsheet', () => {
    expect(normalizeSellerName('  BEN  ')).toBe('ben');
    expect(normalizeSellerName('Som​ Chai')).toBe('som chai');
    expect(normalizeSellerName('Som   Chai')).toBe('som chai');
  });

  it('strips a title, because "K.Ben" and "Ben" are one person', () => {
    expect(normalizeSellerName('K.Ben')).toBe('ben');
    expect(normalizeSellerName('K. Ben')).toBe('ben');
    expect(normalizeSellerName('Khun Ben')).toBe('ben');
    expect(normalizeSellerName('Mr. Ben')).toBe('ben');
  });

  it('but a name that merely starts with K keeps its first letter', () => {
    // the dot is required for the one-letter form — "Ken" losing it would be a different person
    expect(normalizeSellerName('Ken')).toBe('ken');
    expect(normalizeSellerName('Kanya Wong')).toBe('kanya wong');
  });

  it('strips a company tail, however many there are', () => {
    expect(normalizeSellerName('Som GTG')).toBe('som');
    expect(normalizeSellerName('Som Sale GTG')).toBe('som');
    expect(normalizeSellerName('Anna Wong')).toBe('anna wong'); // a surname is not a tail
  });

  it('is not fuzzy — a near miss is a person’s decision, not a guess', () => {
    expect(normalizeSellerName('Anan')).not.toBe(normalizeSellerName('Anna'));
  });

  it('an empty or junk name has no key at all', () => {
    expect(linkKeyOf('')).toBe('');
    expect(linkKeyOf(null)).toBe('');
    expect(linkKeyOf('   ')).toBe('');
    expect(firstTokenOf('Som Chai')).toBe('som');
  });
});

describe('the order of the rule', () => {
  it('an exact full name wins', () => {
    expect(resolveSeller('Anna Wong', index)).toEqual({ userId: 'u-anna', how: 'full_name' });
  });

  it('a unique first name matches — today’s behaviour, kept', () => {
    // "Som Chai" is the account; the import wrote only "Som"
    expect(resolveSeller('Som', index)).toEqual({ userId: 'u-som', how: 'first_token' });
  });

  it('a company tail does not stop a full-name match', () => {
    // Ben's account name IS "Ben", so "Ben GTG" normalizes onto the full name, not the first token
    expect(resolveSeller('Ben GTG', index)).toEqual({ userId: 'u-ben', how: 'full_name' });
    expect(resolveSeller('K.Ben', index)).toEqual({ userId: 'u-ben', how: 'full_name' });
  });

  it('two people with one first name is NOT a match — it is reported', () => {
    const m = resolveSeller('Anna', index);
    expect(m.userId).toBeNull();
    expect(m.how).toBe('ambiguous');
    expect(m.candidates).toEqual(['u-anna', 'u-anna2']);
  });

  it('a name nobody has is unknown, not attached to the nearest spelling', () => {
    expect(resolveSeller('Chaiwat', index)).toEqual({ userId: null, how: 'unknown' });
  });

  it('an administrator’s mapping outranks every guess', () => {
    const links = new Map([['anna', { key: 'anna', userId: 'u-anna2' }]]);
    expect(resolveSeller('Anna', index, links)).toEqual({ userId: 'u-anna2', how: 'link' });
    // and it wins over a full-name match too, because a person decided it
    const override = new Map([['anna wong', { key: 'anna wong', userId: 'u-ben' }]]);
    expect(resolveSeller('Anna Wong', index, override)).toEqual({ userId: 'u-ben', how: 'link' });
  });

  it('"not a seller" is a decision, and never falls through to a guess', () => {
    const links = new Map([['som', { key: 'som', userId: null, ignored: true }]]);
    expect(resolveSeller('Som', index, links)).toEqual({ userId: null, how: 'ignored' });
  });

  it('every outcome has a sentence for the admin to read', () => {
    for (const how of ['link', 'full_name', 'first_token', 'ignored', 'ambiguous', 'unknown'] as const) {
      expect(MATCH_REASON[how]).toBeTruthy();
    }
  });
});

describe('the work list', () => {
  const rows = [
    { importedSellerName: 'Anna', value: 5_000_000, closedAt: '2026-10-10T00:00:00.000Z' },
    { importedSellerName: 'Chaiwat', value: 9_000_000, closedAt: '2026-10-12T00:00:00.000Z' },
    { importedSellerName: 'Chaiwat', value: 1_000_000, closedAt: '2026-10-14T00:00:00.000Z' },
    { importedSellerName: 'Som', value: 2_000_000, closedAt: '2026-10-11T00:00:00.000Z' },
    { importedSellerName: '', value: 100, closedAt: null },
  ];

  it('shows only the names that still need a person', () => {
    const list = unmatchedNames(rows, index);
    // Som resolves on its own, and the blank name is not work
    expect(list.map((u) => u.name)).toEqual(['Chaiwat', 'Anna']);
  });

  it('sorted by money, because that is the order being wrong costs something', () => {
    const list = unmatchedNames(rows, index);
    expect(list[0].name).toBe('Chaiwat');
    expect(list[0].deals).toBe(2);
    expect(list[0].value).toBe(10_000_000);
  });

  it('carries the reason and the candidates, so the admin knows which action to take', () => {
    const list = unmatchedNames(rows, index);
    const anna = list.find((u) => u.name === 'Anna')!;
    expect(anna.how).toBe('ambiguous');
    expect(anna.candidates).toEqual(['u-anna', 'u-anna2']);
    expect(list.find((u) => u.name === 'Chaiwat')!.how).toBe('unknown');
  });

  it('and the last date it was seen, newest of its own rows', () => {
    const list = unmatchedNames(rows, index);
    expect(list.find((u) => u.name === 'Chaiwat')!.lastSeen).toBe('2026-10-14T00:00:00.000Z');
  });

  it('a mapped or ignored name leaves the list', () => {
    const links = new Map([
      ['anna', { key: 'anna', userId: 'u-anna' }],
      ['chaiwat', { key: 'chaiwat', userId: null, ignored: true }],
    ]);
    expect(unmatchedNames(rows, index, links)).toEqual([]);
  });

  it('two spellings of one name are one row of work', () => {
    const list = unmatchedNames(
      [{ importedSellerName: 'K.Chaiwat', value: 1 }, { importedSellerName: 'Chaiwat GTG', value: 2 }],
      index,
    );
    expect(list).toHaveLength(1);
    expect(list[0].deals).toBe(2);
  });
});

describe('the name is kept where it can be mapped later', () => {
  it('as a column on the deal, not only inside a note', () => {
    expect(SCHEMA).toContain('importedSellerName String?   @map("imported_seller_name")');
    expect(MIGRATION).toContain('ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "imported_seller_name" TEXT');
  });

  it('both importers record it', () => {
    expect(DEALS).toContain('importedSellerName: v.seller ?? null');
    expect(DEALS).toContain('importedSellerName: clean(r.employeeName)');
  });

  it('and deals imported months ago are recovered from their note by the migration', () => {
    // "Venio DealSummary — emp: <name> · <update>" — everything after "emp: " up to the separator
    expect(MIGRATION).toContain(`substring("note" FROM 'emp: (.*)$')`);
    expect(MIGRATION).toContain(`WHERE "imported_seller_name" IS NULL`);
    expect(MIGRATION).toContain('Seller name links ready');
  });

  it('the importers use the shared rule instead of their own first-token map', () => {
    expect(DEALS).toContain('private async sellerResolver()');
    expect(DEALS).toContain("from './seller-link.rules'");
    expect(DEALS).not.toContain('userFirstTokenMap');
    expect(DEALS).not.toContain('private resolveUserId(');
  });
});

describe('mapping is a manager’s job or above', () => {
  it('checked against the permanent role, not the switcher', () => {
    expect(SERVICE).toContain("export const SELLER_LINK_ROLES = ['admin', 'super_admin', 'manager']");
    expect(SERVICE).toContain("SELLER_LINK_ROLES.includes(String(user.role ?? ''))");
    // `activeRole` appears only in the comment saying it is NOT what the gate reads
    expect(SERVICE).not.toContain('user.activeRole');
  });

  it('and the guard list matches it, so the service is the one that decides', () => {
    const i = CONTROLLER.indexOf("@Get('seller-links')");
    expect(CONTROLLER.slice(Math.max(0, i - 400), i)).toContain("@Roles('admin', 'super_admin', 'manager')");
    expect(SERVICE).toContain('assertAdmin');
  });

  it('and the page refuses to offer the controls to anybody else', () => {
    expect(PAGE).toContain("isAdmin = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '')");
    expect(PAGE).not.toContain('activeRole');
  });
});

describe('what mapping does to the deals already imported', () => {
  it('it fills blanks only — a seller somebody assigned by hand is never reassigned', () => {
    expect(SERVICE).toContain('saleId: null, importedSellerName: { not: null }');
    expect(SERVICE).toContain('private async apply(');
  });

  it('matching is on the normalized key, so "K.Ben" and "Ben GTG" are the same person', () => {
    expect(SERVICE).toContain('linkKeyOf(r.importedSellerName) === key');
  });

  it('removing a mapping keeps the attribution it made, and says so', () => {
    expect(SERVICE).toContain('keptAttribution: true');
    expect(PAGE).toContain('keep their seller');
  });

  it('and the admin is told how many deals a mapping moved', () => {
    expect(SERVICE).toContain('return { link, applied }');
    expect(PAGE).toContain('deal${data?.applied === 1 ? \'\' : \'s\'} attributed');
  });
});

describe('it is reachable, and the unmapped money is visible', () => {
  it('a card in Settings and a route', () => {
    expect(SETTINGS).toContain('/settings/seller-mapping');
    expect(SETTINGS).toContain('Imported seller names');
    expect(APP).toContain('<Route path="/settings/seller-mapping"');
  });

  it('the sales list shows the imported name instead of a dash', () => {
    expect(ONEREPORT).toContain('r.importedSellerName');
    expect(ONEREPORT).toContain('(not mapped)');
  });

  it('and the page leads with how much money is sitting under nobody', () => {
    expect(PAGE).toContain('of sales sitting under nobody');
    expect(SERVICE).toContain('value: unmatched.reduce(');
  });
});

/**
 * Mango writes a seller as "MR  THANT SYNN AUNG (HARRY)" — a title with no dot, double spaces, the
 * legal name, and the nickname in brackets. Our own people are recorded under the nickname, so
 * before this the bracket was thrown away and almost every Mango name read as "not mapped"
 * (owner, 2026-10-17: the first real Mango read showed 12 sellers in September, 6 unmatched).
 */
describe('a Mango seller name', () => {
  const people = [
    { id: 'u-anna', name: 'Anna' },
    { id: 'u-taisa', name: 'Taisa' },
    { id: 'u-thomas', name: 'Thomas' },
    { id: 'u-ice', name: 'Ice' },
    { id: 'u-ken', name: 'Ken' },
  ];
  const index = buildCandidateIndex(people);
  const of = (raw: string) => resolveSeller(raw, index);

  it('matches on the nickname in brackets when the legal name matches nobody', () => {
    expect(of('MS  TAISIIA  OSAULENKO (TAISA)')).toEqual({ userId: 'u-taisa', how: 'nickname' });
    expect(of('MS  PAIRIN  SUPROMIN (ICE)')).toEqual({ userId: 'u-ice', how: 'nickname' });
  });

  it('and still prefers a full-name match over the bracket', () => {
    expect(of('Anna (ICE)').how).toBe('full_name');
    expect(of('Anna (ICE)').userId).toBe('u-anna');
  });

  it('counts the two spellings Mango holds as ONE person', () => {
    expect(normalizeSellerName('MR  THOMAS ROTHERHAM (THOMAS)'))
      .toBe(normalizeSellerName('MR  THOMAS ROTHERHAM'));
    expect(linkKeyOf('MRS  LENNIE MURILLO ZERRUDO (LENNIE)'))
      .toBe(linkKeyOf('LENNIE MURILLO ZERRUDO (LENNIE)'));
  });

  it('leaves a name with no bracket exactly as it was', () => {
    expect(of('MR  THANT SYNN AUNG').how).toBe('unknown');
    expect(nicknameOf('MR  THANT SYNN AUNG')).toBe('');
  });

  it('reports a nickname two of our people answer to, instead of guessing', () => {
    // two accounts whose whole name normalizes to "anna" — the case that used to hand the first
    // one somebody else's sales
    const twoAnnas = buildCandidateIndex([
      { id: 'u-a1', name: 'Anna' },
      { id: 'u-a2', name: 'K.Anna' },
    ]);
    const m = resolveSeller('MS  SOMEBODY ELSE (ANNA)', twoAnnas);
    expect(m.userId).toBeNull();
    expect(m.how).toBe('ambiguous');
    expect(m.candidates).toEqual(['u-a1', 'u-a2']);
  });

  it('still does not eat the first letter of a real name', () => {
    expect(of('Ken')).toEqual({ userId: 'u-ken', how: 'full_name' });
    expect(normalizeSellerName('Ken')).toBe('ken');
  });

  it('takes the LAST bracket, so a stray one earlier cannot win', () => {
    expect(nicknameOf('MR  (DO NOT USE) THANT SYNN AUNG (HARRY)')).toBe('harry');
  });

  it('the reason shown beside the name says why it matched', () => {
    expect(MATCH_REASON.nickname).toBe('Matched on the nickname in brackets');
  });
});

/** The page the owner actually opens had an admin-only API behind a card a manager can see. */
describe('who may map a name', () => {
  it('a manager may, because the Settings card is already shown to a manager', () => {
    expect(SELLER_LINK_ROLES).toEqual(['admin', 'super_admin', 'manager']);
  });

  it('a seller may not', () => {
    for (const role of ['sales', 'closer', 'support', 'agency_user', 'read_only', '']) {
      expect(SELLER_LINK_ROLES.includes(role)).toBe(false);
    }
  });

  it('and the refusal names everybody who may, so nobody is sent to the wrong person', () => {
    expect(SERVICE).toContain('Only an administrator, super admin or manager can map an imported seller name');
    expect(CONTROLLER).toContain("@Roles('admin', 'super_admin', 'manager')");
  });
});

/** One person, one row: Mango's two spellings of Thomas were two rows of one room each. */
describe('the Mango by-seller table', () => {
  it('groups on the normalized name, not the spelling', () => {
    // the grouping key now comes from one shared helper, so the caption's count cannot drift
    // from the table's rows again
    expect(MANGO_RULES).toContain('const key = sellerKeyOf(r) || shown');
    expect(MANGO_RULES).toContain('return shown ? (normalizeSellerName(shown) || shown)');
  });

  it('and shows the longest spelling, the one carrying the nickname', () => {
    expect(MANGO_RULES).toContain('if (shown.length > entry.saleName.length) entry.saleName = shown');
  });

  it('attributes the merged row from that longest spelling, not from whichever arrived first', () => {
    // Mango holds Harry as "MR  THANT SYNN AUNG (HARRY)" and "MR  THANT SYNN AUNG". Both land in
    // one group; only the first carries the nickname, so resolving per row would leave the group
    // unattributed whenever the plain spelling came back first.
    expect(MANGO_RULES).toContain('.map((e) => ({ ...e, ...resolve(e.saleName) }))');
    // the per-row form is gone from the file entirely
    expect(MANGO_RULES).not.toContain('...resolve(r.saleName)');
  });
});

/**
 * The owner mapped "Chu GTG" to an account on 17 October (35 deals, 122.5M baht). Mango holds the
 * same person as "MS  CHUTIMA  SOMBOON (CHU)", which still read "not mapped": the link was keyed
 * on `chu`, the Mango name keys on `chutima somboon`, and the bracket was only ever compared
 * against ACCOUNT names, never against a mapping a person had already made.
 */
describe('a mapping somebody made applies to the bracketed spelling too', () => {
  const index = buildCandidateIndex([{ id: 'u-chu', name: 'ChuNaKaa' }]);
  const links = new Map([['chu', { key: 'chu', userId: 'u-chu' }]]);

  it('the Mango spelling follows the link made on the nickname', () => {
    expect(resolveSeller('MS  CHUTIMA  SOMBOON (CHU)', index, links))
      .toEqual({ userId: 'u-chu', how: 'link' });
  });

  it('and so does the name the link was made on', () => {
    expect(resolveSeller('Chu GTG', index, links)).toEqual({ userId: 'u-chu', how: 'link' });
  });

  it('"not a seller" on a nickname is obeyed, not fallen through', () => {
    const ignored = new Map([['walk', { key: 'walk', userId: null, ignored: true }]]);
    expect(resolveSeller('MR  SOMEBODY  SOMEBODY (WALK)', index, ignored))
      .toEqual({ userId: null, how: 'ignored' });
  });

  it('a link on the WHOLE name still outranks the nickname', () => {
    const both = new Map([
      ['chutima somboon', { key: 'chutima somboon', userId: 'u-full' }],
      ['chu', { key: 'chu', userId: 'u-chu' }],
    ]);
    expect(resolveSeller('MS  CHUTIMA  SOMBOON (CHU)', index, both).userId).toBe('u-full');
  });

  it('with no link at all the account name still does the matching', () => {
    expect(resolveSeller('MS  CHUTIMA  SOMBOON (CHUNAKAA)', index).userId).toBe('u-chu');
  });
});

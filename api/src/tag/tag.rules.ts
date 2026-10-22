/**
 * One vocabulary for the tags on leads and deals.
 *
 * Both already carried tags before this: `customer_leads.tags` is a text array the lead form writes
 * through a free-text Autocomplete with `options={[]}` — no suggestions at all — and `bookings.labels`
 * is a second text array, shown on the deal cards with five hard-coded colours in `DealsPage.tsx` and
 * written only by the Venio import. Two stores, no shared list, no colours anyone could manage, and
 * nothing to stop "walk in", "Walk-in", "WALK IN " and " walk-in" becoming four different tags on the
 * board.
 *
 * This registry is the vocabulary: one row per tag concept, with the display spelling, a colour and
 * which kinds of record may use it. The per-record assignment stays in the arrays it is already in —
 * see the note on `NORMALISATION` below for why — and the registry is what makes a name canonical,
 * suggestible, colourable and searchable.
 */

/** Which kinds of record a tag may be put on. */
export type TagScope = 'lead' | 'deal' | 'both';
export const TAG_SCOPES: TagScope[] = ['lead', 'deal', 'both'];

export const MAX_TAG_LENGTH = 40;

/** A tag applies to leads when its scope is `lead` or `both`, and to deals likewise. */
export function appliesTo(scope: string, kind: 'lead' | 'deal'): boolean {
  return scope === 'both' || scope === kind;
}

/**
 * NORMALISATION — what makes two spellings the same tag.
 *
 * Trim the ends, collapse every run of whitespace to one space, compare case-insensitively. The
 * display spelling an administrator types is kept as the label; the folded form is the key, and the
 * key is unique, so "Walk-in" and "walk in " cannot both exist as definitions.
 *
 * The records keep storing the **label**, not the key. That is deliberate: the arrays already hold
 * names, every existing filter (`tags hasSome`, `labels has`) and every export reads them as names,
 * and rewriting live rows to keys would silently empty those filters for anything not migrated
 * perfectly. A rename therefore rewrites the arrays as well — see `TagService.rename` — which is one
 * statement per table inside a transaction.
 */
export function tagKey(input: string): string {
  return collapse(input).toLowerCase();
}

/** The display spelling, trimmed and with its inner whitespace collapsed. */
export function tagLabel(input: string): string {
  return collapse(input);
}

function collapse(input: string): string {
  return String(input ?? '').replace(/\s+/g, ' ').trim();
}

export interface TagInput {
  label: string;
  color?: string | null;
  scope?: string | null;
}

export interface ValidTag {
  key: string;
  label: string;
  color: string;
  scope: TagScope;
}

/**
 * Checks a tag an administrator typed, and answers with the row to store or why not.
 *
 * Returns a result rather than throwing so the rules stay testable without Nest, and so a bulk
 * operation can report every rejection at once instead of stopping at the first.
 */
export function validateTag(input: TagInput): { ok: true; tag: ValidTag } | { ok: false; error: string } {
  const label = tagLabel(input.label ?? '');
  if (!label) return { ok: false, error: 'A tag needs a name' };
  if (label.length > MAX_TAG_LENGTH) {
    return { ok: false, error: `A tag name is at most ${MAX_TAG_LENGTH} characters` };
  }
  // A comma would break every filter that passes tags as a comma-separated list in the query string.
  if (label.includes(',')) return { ok: false, error: 'A tag name cannot contain a comma' };

  const scope = (input.scope ?? 'both') as TagScope;
  if (!TAG_SCOPES.includes(scope)) {
    return { ok: false, error: `Scope must be one of ${TAG_SCOPES.join(', ')}` };
  }

  const color = normaliseColor(input.color);
  if (!color) return { ok: false, error: 'Colour must be a hex value such as #2E7D32' };

  return { ok: true, tag: { key: tagKey(label), label, color, scope } };
}

/** `#abc` and `#aabbcc` in any case become `#AABBCC`; anything else is rejected. An empty value takes the default. */
export function normaliseColor(input: string | null | undefined): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return DEFAULT_TAG_COLOR;
  const m = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw);
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${hex.toUpperCase()}`;
}

export const DEFAULT_TAG_COLOR = '#9CA3AF';

/**
 * Folds a list of names typed on a record down to the canonical spellings.
 *
 * Used on every write to a lead's `tags` or a deal's `labels`, so the same tag cannot arrive twice
 * in different cases and the board cannot grow a near-duplicate. A name with no definition is kept
 * as typed rather than dropped: the register is a vocabulary, not a whitelist, and silently throwing
 * away what somebody typed is worse than an untidy tag.
 */
export function canonicalise(
  names: unknown,
  known: { key: string; label: string }[],
): string[] {
  const byKey = new Map(known.map((t) => [t.key, t.label]));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(names) ? names : []) {
    const label = tagLabel(String(raw ?? ''));
    if (!label || label.length > MAX_TAG_LENGTH) continue;
    const key = tagKey(label);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(byKey.get(key) ?? label);
  }
  return out;
}

/**
 * The tags a free-text search term should match.
 *
 * A term matches a tag by substring on either the name or the key, so searching "face" finds
 * Facebook and searching "walk" finds Walk-in. The caller ORs the result into its own field search
 * as `hasSome`, which is why this returns labels: that is what the records store.
 */
export function tagsMatching(term: string, known: { key: string; label: string }[]): string[] {
  const needle = tagKey(term);
  if (!needle) return [];
  return known.filter((t) => t.key.includes(needle) || tagKey(t.label).includes(needle)).map((t) => t.label);
}

/**
 * The tags every installation starts with.
 *
 * The first eight are the ones the owner asked for. The five after them are the deal labels that
 * already existed — `FQ`, `TC`, `TQ`, `FO`, `TO`, written by the Venio import and drawn on the deal
 * cards — kept with the exact colours `DealsPage.tsx` drew them in, so nothing on the board changes
 * appearance the day this ships.
 */
export const SEED_TAGS: ValidTag[] = [
  { key: 'online', label: 'Online', color: '#1E88E5', scope: 'both' },
  { key: 'agency', label: 'Agency', color: '#00897B', scope: 'both' },
  { key: 'facebook', label: 'Facebook', color: '#1877F2', scope: 'both' },
  { key: 'line', label: 'LINE', color: '#06C755', scope: 'both' },
  { key: 'walk-in', label: 'Walk-in', color: '#F9A825', scope: 'both' },
  { key: 'referral', label: 'Referral', color: '#8E24AA', scope: 'both' },
  { key: 'vip', label: 'VIP', color: '#D81B60', scope: 'both' },
  { key: 'investor', label: 'Investor', color: '#5E35B1', scope: 'both' },
  { key: 'fq', label: 'FQ', color: '#7C3AED', scope: 'deal' },
  { key: 'tc', label: 'TC', color: '#14B8A6', scope: 'deal' },
  { key: 'tq', label: 'TQ', color: '#EC4899', scope: 'deal' },
  { key: 'fo', label: 'FO', color: '#F59E0B', scope: 'deal' },
  { key: 'to', label: 'TO', color: '#3B82F6', scope: 'deal' },
];

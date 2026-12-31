/**
 * Matching an imported seller NAME to one of our own people (owner, 2026-10-16).
 *
 * ── The problem ─────────────────────────────────────────────────────────────
 *
 * Sales arrive from Venio and from spreadsheets carrying the seller as free text — "Anna Sale",
 * "K.Ben", "Som GTG". The import matched it by the FIRST TOKEN of the name, lowercased, and took
 * the first user who shared it; anything it could not match left the deal with no seller at all.
 * Two faults came out of that:
 *
 *   · a deal whose seller name did not match any account landed unattributed, and the name survived
 *     only inside a note. Nobody could fix it without re-importing;
 *   · two people called Anna meant the first Anna in the table silently took the other's sales.
 *
 * ── The rule now ────────────────────────────────────────────────────────────
 *
 * In order, and the order is the point:
 *
 *   1. A LINK an administrator made. A human's decision outranks every guess, for ever, and is
 *      never overwritten by a later import.
 *   2. An exact match on the whole normalized name.
 *   3. A LINK on the nickname in brackets, then a unique match on it. Mango writes a seller as
 *      "MR  THANT SYNN AUNG (HARRY)", and our own people are recorded under exactly that nickname,
 *      so for a Mango name the bracket is usually the only part that can match anything.
 *   4. A unique first-token match — today's behaviour, kept, because it is right most of the time.
 *   5. Nothing. Two candidates for one name is NOT a match: it is reported as ambiguous and waits
 *      for a person, because guessing here moves somebody's sales onto somebody else.
 *
 * A name can also be marked "not a seller" (Walk-in, Admin, an agency's own staff), which is what
 * lets the unmatched list reach zero instead of being ignored.
 */

export type SellerMatchHow = 'link' | 'full_name' | 'nickname' | 'first_token' | 'ignored' | 'ambiguous' | 'unknown';

export interface SellerMatch {
  userId: string | null;
  how: SellerMatchHow;
  /** Candidate ids when the name was ambiguous — the admin picks from these. */
  candidates?: string[];
}

export interface SellerCandidate {
  id: string;
  name: string;
}

export interface SellerLink {
  key: string;
  userId: string | null;
  ignored?: boolean;
}

/**
 * Titles, in two shapes, because both are written here:
 *   · the abbreviation with a dot and often no space — "K.Ben", "K. Ben", "Kh.Som";
 *   · the word with a space — "Khun Ben", "Mr Ben".
 *
 * The dot is REQUIRED for the one-letter form. Without it, "Ken" would lose its first letter and
 * become a different person, which is the worst thing a normalizer can do.
 */
const TITLES = /^(?:(?:k|kh|khun|mr|mrs|ms|miss|dr)\.\s*|(?:khun|mr|mrs|ms|miss|dr)\s+)/i;
/** Suffixes that say which company, not which person. */
const COMPANY_TAIL = /\s+(gtg|ctn|chaithanin|sale|sales)$/i;

/**
 * A nickname in brackets, which is how Mango writes a seller: "MR  THANT SYNN AUNG (HARRY)".
 *
 * It matters twice. It comes OUT of the key, so "MR THOMAS ROTHERHAM (THOMAS)" and "MR THOMAS
 * ROTHERHAM" are one person rather than two rows splitting his sales; and it is tried as a name of
 * its own, because our own people are recorded by exactly that nickname — Anna, Lennie, Taisa —
 * so the bracket is usually the only part of a Mango name that can match anything at all.
 */
const NICKNAME = /\(([^)]+)\)/g;

/** The nickname Mango put in brackets, normalized; '' when there is none. */
export function nicknameOf(raw: string | null | undefined): string {
  const hits = [...String(raw ?? '').matchAll(NICKNAME)].map((m) => m[1]);
  if (!hits.length) return '';
  // the LAST bracket: "MRS  ANNA  POTAPOVA (ANNA)" has one, and a stray bracket earlier in a
  // pasted name should not win over the one at the end
  return normalizeSellerName(hits[hits.length - 1]);
}

/**
 * The comparable form of a name: no title, no company tail, single spaces, lower case.
 *
 * Deliberately NOT fuzzy. A near-match ("Anna" vs "Anan") is exactly the case a person should
 * decide, and a spelling distance that quietly attributes a sale is worse than an empty cell.
 */
export function normalizeSellerName(raw: string | null | undefined): string {
  let s = String(raw ?? '').replace(/[​-‍﻿]/g, '').trim();
  if (!s) return '';
  s = s.replace(TITLES, '');
  s = s.replace(NICKNAME, ' ');
  // the tail is stripped repeatedly: "Som Sale GTG" is one person, not a company called Sale
  let before = '';
  while (before !== s) { before = s; s = s.replace(COMPANY_TAIL, '').trim(); }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The storage key for a link — the same normalization, so one key per real name. */
export function linkKeyOf(raw: string | null | undefined): string {
  return normalizeSellerName(raw);
}

export function firstTokenOf(raw: string | null | undefined): string {
  const n = normalizeSellerName(raw);
  return n ? n.split(' ')[0] : '';
}

export interface CandidateIndex {
  byFull: Map<string, string[]>;
  byFirst: Map<string, string[]>;
}

/**
 * Both indexes keep LISTS, never one winner. The old map kept the first user it saw for a first
 * name, which is how one Anna ended up with another Anna's deals; a list makes the ambiguity
 * visible so it can be reported instead of resolved by table order.
 */
export function buildCandidateIndex(candidates: SellerCandidate[]): CandidateIndex {
  const byFull = new Map<string, string[]>();
  const byFirst = new Map<string, string[]>();
  for (const c of candidates) {
    const full = normalizeSellerName(c.name);
    if (!full) continue;
    byFull.set(full, [...(byFull.get(full) ?? []), c.id]);
    const first = full.split(' ')[0];
    if (first) byFirst.set(first, [...(byFirst.get(first) ?? []), c.id]);
  }
  return { byFull, byFirst };
}

export function resolveSeller(
  raw: string | null | undefined,
  index: CandidateIndex,
  links: Map<string, SellerLink> = new Map(),
): SellerMatch {
  const key = linkKeyOf(raw);
  if (!key) return { userId: null, how: 'unknown' };

  const link = links.get(key);
  if (link) {
    // "not a seller" is a decision too, and it must not fall through to a guess
    if (link.ignored || !link.userId) return { userId: null, how: 'ignored' };
    return { userId: link.userId, how: 'link' };
  }

  const full = index.byFull.get(key) ?? [];
  if (full.length === 1) return { userId: full[0], how: 'full_name' };
  if (full.length > 1) return { userId: null, how: 'ambiguous', candidates: full };

  // The nickname is tried BEFORE the first token, and it is a stronger signal: "(TAISA)" is the
  // name her account is under, while "Taisiia" — her first token in Mango — matches nobody.
  const nick = nicknameOf(raw);
  if (nick) {
    // A LINK on the nickname counts here too. Somebody who maps "Chu GTG" to an account has
    // decided who Chu is; Mango's "MS  CHUTIMA  SOMBOON (CHU)" is the same person, and making
    // them map the same person twice is how a mapping page stops being believed.
    const nickLink = links.get(nick);
    if (nickLink) {
      if (nickLink.ignored || !nickLink.userId) return { userId: null, how: 'ignored' };
      return { userId: nickLink.userId, how: 'link' };
    }
    const byFull = index.byFull.get(nick) ?? [];
    if (byFull.length === 1) return { userId: byFull[0], how: 'nickname' };
    if (byFull.length > 1) return { userId: null, how: 'ambiguous', candidates: byFull };
    const byFirst = index.byFirst.get(nick.split(' ')[0]) ?? [];
    if (byFirst.length === 1) return { userId: byFirst[0], how: 'nickname' };
    if (byFirst.length > 1) return { userId: null, how: 'ambiguous', candidates: byFirst };
  }

  const first = index.byFirst.get(key.split(' ')[0]) ?? [];
  if (first.length === 1) return { userId: first[0], how: 'first_token' };
  if (first.length > 1) return { userId: null, how: 'ambiguous', candidates: first };

  return { userId: null, how: 'unknown' };
}

/** Did this name get attributed to somebody? */
export function isMatched(m: SellerMatch): boolean {
  return !!m.userId;
}

/** What the Settings page prints beside a name, so the admin knows why it is waiting for them. */
export const MATCH_REASON: Record<SellerMatchHow, string> = {
  link: 'Mapped by an administrator',
  full_name: 'Matched on the full name',
  nickname: 'Matched on the nickname in brackets',
  first_token: 'Matched on the first name',
  ignored: 'Marked as not a seller',
  ambiguous: 'More than one of our people share this name — pick the right one',
  unknown: 'No account matches this name',
};

export interface UnmatchedName {
  name: string;
  key: string;
  deals: number;
  value: number;
  how: SellerMatchHow;
  candidates: string[];
  lastSeen: string | null;
}

export interface ImportedRow {
  importedSellerName?: string | null;
  value?: number | null;
  closedAt?: Date | string | null;
}

/**
 * The work list: every imported name that is still not attributed, with how many deals and how much
 * money hang on it, biggest first.
 *
 * Sorted by value because that is the order in which getting it wrong costs something. A name that
 * resolves on its own never appears here — the list is work, not an inventory.
 */
export function unmatchedNames(
  rows: ImportedRow[],
  index: CandidateIndex,
  links: Map<string, SellerLink> = new Map(),
): UnmatchedName[] {
  const map = new Map<string, UnmatchedName>();
  for (const r of rows) {
    const raw = String(r.importedSellerName ?? '').trim();
    if (!raw) continue;
    const match = resolveSeller(raw, index, links);
    if (isMatched(match) || match.how === 'ignored') continue;
    const key = linkKeyOf(raw);
    const entry = map.get(key) ?? {
      name: raw, key, deals: 0, value: 0, how: match.how,
      candidates: match.candidates ?? [], lastSeen: null,
    };
    entry.deals += 1;
    entry.value += Number(r.value ?? 0) || 0;
    const at = r.closedAt ? new Date(r.closedAt).toISOString() : null;
    if (at && (!entry.lastSeen || at > entry.lastSeen)) entry.lastSeen = at;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.value - a.value || b.deals - a.deals);
}

/**
 * Mango's seller names that count under nobody (owner, 2026-12-29: "Jason and online sold need to
 * see it also").
 *
 * The rooms Mango sold are credited from the seller NAME on each row, read again at every load, so a
 * name that matches no account was counted in the units sold but in no salesperson's bar - and the
 * work list above only reads the deal board, so the name was invisible there too and nobody could
 * map it. This is the same work list for Mango.
 *
 * The grouping is Mango's own by-seller grouping (mango-sales.rules.ts `bySeller`): one row per
 * normalized name, shown and resolved by its LONGEST spelling, because only that one carries the
 * nickname in brackets. A mapping is then saved on the key of that spelling, which is the key the
 * reports look up - so a name mapped here counts under its person on the next load, with nothing to
 * apply afterwards.
 *
 * A second list is kept apart: a name that DID match an account, but an account with no staff
 * profile. Every report counts people by their staff profile, so those rooms still count under
 * nobody, and the fix is a different one - give the person a profile, or map the name elsewhere.
 */
export interface MangoNameRow {
  saleName?: string | null;
  saleCode?: string | null;
  netAmount?: number | null;
  bookDate?: Date | string | null;
  cancelled?: boolean | null;
}

export interface MangoUnmatchedName {
  name: string;
  key: string;
  rooms: number;
  value: number;
  how: SellerMatchHow;
  candidates: string[];
  lastSeen: string | null;
}

export interface MangoNoProfileName {
  name: string;
  key: string;
  userId: string;
  rooms: number;
  value: number;
  lastSeen: string | null;
}

export function mangoNameWork(
  rows: readonly MangoNameRow[],
  index: CandidateIndex,
  links: Map<string, SellerLink> = new Map(),
  hasProfile: (userId: string) => boolean = () => true,
): { unmatched: MangoUnmatchedName[]; noProfile: MangoNoProfileName[] } {
  const groups = new Map<string, { name: string; rooms: number; value: number; lastSeen: string | null }>();
  for (const r of rows) {
    if (r.cancelled) continue;
    const shown = String(r.saleName || r.saleCode || '').trim();
    if (!shown) continue;
    const key = normalizeSellerName(shown) || shown;
    const g = groups.get(key) ?? { name: shown, rooms: 0, value: 0, lastSeen: null };
    if (shown.length > g.name.length) g.name = shown;
    g.rooms += 1;
    g.value = Math.round((g.value + (Number(r.netAmount ?? 0) || 0)) * 100) / 100;
    const at = r.bookDate ? new Date(r.bookDate) : null;
    const day = at && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
    if (day && (!g.lastSeen || day > g.lastSeen)) g.lastSeen = day;
    groups.set(key, g);
  }
  const unmatched: MangoUnmatchedName[] = [];
  const noProfile: MangoNoProfileName[] = [];
  for (const g of groups.values()) {
    const match = resolveSeller(g.name, index, links);
    const key = linkKeyOf(g.name) || g.name;
    if (match.how === 'ignored') continue;
    if (match.userId) {
      if (!hasProfile(match.userId)) noProfile.push({ name: g.name, key, userId: match.userId, rooms: g.rooms, value: g.value, lastSeen: g.lastSeen });
      continue;
    }
    unmatched.push({ name: g.name, key, rooms: g.rooms, value: g.value, how: match.how, candidates: match.candidates ?? [], lastSeen: g.lastSeen });
  }
  const order = (a: { value: number; rooms: number }, b: { value: number; rooms: number }) => b.value - a.value || b.rooms - a.rooms;
  return { unmatched: unmatched.sort(order), noProfile: noProfile.sort(order) };
}

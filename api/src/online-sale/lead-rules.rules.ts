import { can, type RoleHolder } from '../common/role-access';
import { ONLINE_SALE_ROLES } from './online-sale.rules';

/**
 * Who gets an online lead (2026-12-10). The manager, on the Online Pipeline: leads are given
 * automatically or by hand, and every lead shows how and by whom; "Thai go to …" (a person not named
 * yet), Russian and Russian-speaking leads go to Osman, other foreigners are shared equally across the
 * online team; add Phak to the online team; show the team's performance. 1,061 online leads had no
 * seller that day.
 *
 * The rules are plain functions here: which language group a customer is in (detectGroup), whom that
 * group goes to (chooseSeller), and how a shared lead is spread (shareChoice). No I/O: the service
 * reads the evidence and gives the leads through the same path as Assign (lead-rules.service.ts).
 *
 * The people are SETTINGS a manager saves, never names in code: the online team, and a person (or
 * "share across the team") for each group. Off is the default, and off changes nothing.
 *
 * NOTHING IS GUESSED. Every group comes with its reason ("Phone +7", "Wrote in Thai"); a lead nothing
 * speaks for is "Language not known", and it is shared like the other foreigners.
 */

/** Who may change the rules and apply what they propose: managers, admins and super admins. */
export const RULES_MANAGER_ROLES = ONLINE_SALE_ROLES;
export const canManageRules = (user: RoleHolder | null | undefined): boolean => can(user, RULES_MANAGER_ROLES);

export const RULE_MODES = ['off', 'propose', 'auto'] as const;
export type RulesMode = (typeof RULE_MODES)[number];

export type GroupKey = 'thai' | 'russian' | 'foreign' | 'unknown';
/** Shown in this order. Where one piece of evidence says both Thai and Russian-speaking, Thai is read first. */
export const GROUPS: { key: GroupKey; label: string }[] = [
  { key: 'thai', label: 'Thai' },
  { key: 'russian', label: 'Russian-speaking' },
  { key: 'foreign', label: 'Other foreigners' },
  { key: 'unknown', label: 'Language not known' },
];
export const GROUP_KEYS: GroupKey[] = GROUPS.map((g) => g.key);
export const groupLabel = (k: GroupKey): string => GROUPS.find((g) => g.key === k)?.label ?? k;

export interface LeadRules {
  mode: RulesMode;
  /** Employee ids of the people who share leads. */
  team: string[];
  /** An employee id, or null: shared across the online team. */
  targets: Record<GroupKey, string | null>;
}

export const DEFAULT_RULES: LeadRules = { mode: 'off', team: [], targets: { thai: null, russian: null, foreign: null, unknown: null } };

/** More people than any online team has; a list longer than this is a mistake, not a team. */
export const MAX_TEAM = 50;
/** The share counts the leads of the last this-many days (shareChoice). */
export const LOAD_DAYS = 30;

const isMode = (v: unknown): v is RulesMode => (RULE_MODES as readonly string[]).includes(v as string);

/**
 * The stored value, read without trusting it. Whatever is not understood reads as its default, so a
 * damaged row turns the rules off rather than breaking the intake that asks for them.
 */
export function readRules(raw: unknown): LeadRules {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const team = Array.isArray(o.team) ? [...new Set(o.team.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))].slice(0, MAX_TEAM) : [];
  const t = o.targets && typeof o.targets === 'object' ? (o.targets as Record<string, unknown>) : {};
  const targets = Object.fromEntries(GROUP_KEYS.map((k) => [k, typeof t[k] === 'string' && (t[k] as string).trim() ? t[k] : null])) as LeadRules['targets'];
  return { mode: isMode(o.mode) ? o.mode : 'off', team, targets };
}

/** What a manager sends, against the people who may be given leads (active, selling, with a login). */
export function cleanRules(input: unknown, people: ReadonlySet<string>): { rules: LeadRules } | { error: string } {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  if (!isMode(o.mode)) return { error: 'Choose Off, Propose only or Automatic on arrival' };
  if (Array.isArray(o.team) && o.team.length > MAX_TEAM) return { error: `At most ${MAX_TEAM} people in the online team` };
  const rules = readRules(o);
  if (rules.team.some((id) => !people.has(id))) {
    return { error: 'Somebody in the online team cannot be given leads now (they left, have no login, or are not Sales, Closer or Online Sale). Take them out and save again.' };
  }
  for (const g of GROUPS) {
    const id = rules.targets[g.key];
    if (id && !people.has(id)) return { error: `The person chosen for ${g.label} leads cannot be given leads now. Choose somebody else, or share them across the team.` };
  }
  if (rules.mode !== 'off' && !rules.team.length && GROUP_KEYS.some((k) => !rules.targets[k])) {
    return { error: 'Choose at least one person for the online team: the groups without a person of their own are shared across it' };
  }
  return { rules };
}

// ─── which language ───────────────────────────────────────────────────────────────────────────

/** What is known about a customer that says which language they speak. */
export interface LeadEvidence {
  nationality?: string | null;
  /** Phone and mobile, in that order. */
  phones?: Array<string | null | undefined>;
  name?: string | null;
  /** What the customer wrote first, oldest first: their first messages, or a lead form's answers. */
  words?: Array<string | null | undefined>;
}
export interface Detected { group: GroupKey; why: string }

// whole words of the recorded nationality; two-letter codes that are English words ("by") are left out
const THAI_NATIONALITY = new Set(['thai', 'thailand', 'tha', 'th', 'ไทย', 'คนไทย']);
const RUSSIAN_NATIONALITY = new Set([
  'russia', 'russian', 'rus', 'ru', 'ukraine', 'ukrainian', 'ukr', 'ua', 'belarus', 'belarusian', 'belarussian', 'byelorussian', 'blr',
  'kazakhstan', 'kazakh', 'kazakhstani', 'kaz', 'kz', 'россия', 'русский', 'русская', 'рф', 'украина', 'беларусь', 'белоруссия', 'казахстан',
]);
/** Words that fill a nationality box without saying one. */
const NO_NATIONALITY = new Set(['unknown', 'none', 'n', 'a', 'na', 'nil', 'null', 'not', 'specified', 'recorded', 'other', 'others', 'foreign', 'foreigner', 'foreigners', 'tbc', 'tba']);

/** Thai, Russian-speaking or another nationality; null when the box says none, or says two. */
export function nationalityGroup(raw: string | null | undefined): 'thai' | 'russian' | 'foreign' | null {
  const words = (raw ?? '').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  if (!words.length) return null;
  const thai = words.some((w) => THAI_NATIONALITY.has(w));
  const russian = words.some((w) => RUSSIAN_NATIONALITY.has(w));
  if (thai !== russian) return thai ? 'thai' : 'russian';
  if (thai && russian) return null; // "Thai / Russian": the box does not decide
  return words.every((w) => NO_NATIONALITY.has(w)) ? null : 'foreign';
}

/**
 * The country a number belongs to, when the number itself says so:
 *   +66, 0066, or 66 followed by a Thai number      Thai
 *   a Thai national number: 06/08/09 + 8 digits (mobile), 02–07 + 7 digits (fixed line)   Thai
 *   +7, +375, +380 (or written without the +, at their full length)   Russian-speaking
 *   any other +country code                         another country
 * Anything else (too short, letters, a national number of another country) says nothing.
 */
export function phoneGroup(raw: string | null | undefined): Detected | null {
  const s = (raw ?? '').replace(/[\s().\-/]/g, '');
  if (!s || /[^+\d]/.test(s)) return null;
  const d = s.replace(/\D/g, '');
  if (s.startsWith('+') || s.startsWith('00')) {
    const n = s.startsWith('00') ? d.slice(2) : d;
    if (n.length < 8) return null;
    if (n.startsWith('66')) return { group: 'thai', why: 'Thai phone number (+66)' };
    for (const code of ['375', '380', '7']) if (n.startsWith(code)) return { group: 'russian', why: `Phone +${code}` };
    return { group: 'foreign', why: 'Foreign phone number' };
  }
  if (/^0[689]\d{8}$/.test(d) || /^0[2-7]\d{7}$/.test(d)) return { group: 'thai', why: 'Thai phone number' };
  if (/^66(?:[689]\d{8}|[2-7]\d{7})$/.test(d)) return { group: 'thai', why: 'Thai phone number (+66)' };
  if (/^7\d{10}$/.test(d)) return { group: 'russian', why: 'Phone +7' };
  for (const code of ['375', '380']) if (new RegExp(`^${code}\\d{9}$`).test(d)) return { group: 'russian', why: `Phone +${code}` };
  return null;
}

/** Thai letters only: not the baht sign, Thai digits or marks of punctuation. */
const THAI_LETTER = /[ก-ฺเ-๎]/;
const CYRILLIC_LETTER = /[Ѐ-ҁҊ-ԯ]/;
const ANY_LETTER = /\p{L}/u;
/** Fewer letters than this is a stray character, not writing. */
const MIN_LETTERS = 2;

/** Which script a text is written in: Thai, Cyrillic, another one (Latin, Chinese…), or none (digits, emoji). */
export function scriptOf(text: string | null | undefined): 'thai' | 'cyrillic' | 'other' | null {
  let thai = 0;
  let cyrillic = 0;
  let other = 0;
  for (const ch of text ?? '') {
    if (THAI_LETTER.test(ch)) thai++;
    else if (CYRILLIC_LETTER.test(ch)) cyrillic++;
    else if (ANY_LETTER.test(ch)) other++;
  }
  // a word or two in Thai or Cyrillic among English says more than the English does
  if (thai >= MIN_LETTERS || cyrillic >= MIN_LETTERS) return thai >= cyrillic ? 'thai' : 'cyrillic';
  return other >= MIN_LETTERS ? 'other' : null;
}

/**
 * The language group, from the strongest evidence there is:
 *   1. the nationality recorded on the customer;
 *   2. Thai or Cyrillic in what they wrote first (their first three messages, or a lead form);
 *   3. their name written in Thai or Cyrillic;
 *   4. the country of their phone. A Thai number is the weakest of all: foreigners here often have
 *      one beside their own, so another number of theirs (+7, +44…) is read first;
 *   5. writing in another script (English, Chinese…): another foreigner;
 *   6. nothing: language not known.
 * Russians in Pattaya with a +66 number are why the phone comes after what they wrote.
 */
export function detectGroup(e: LeadEvidence): Detected {
  const nationality = (e.nationality ?? '').trim();
  const nat = nationalityGroup(nationality);
  if (nat) return { group: nat, why: `Nationality: ${nationality}` };

  const scripts = (e.words ?? []).map(scriptOf).filter((s): s is 'thai' | 'cyrillic' | 'other' => !!s);
  const wrote = scripts.find((s) => s !== 'other');
  if (wrote === 'thai') return { group: 'thai', why: 'Wrote in Thai' };
  if (wrote === 'cyrillic') return { group: 'russian', why: 'Wrote in Cyrillic' };

  const named = scriptOf(e.name);
  if (named === 'thai') return { group: 'thai', why: 'Name written in Thai' };
  if (named === 'cyrillic') return { group: 'russian', why: 'Name written in Cyrillic' };

  const phones = (e.phones ?? []).map(phoneGroup).filter((p): p is Detected => !!p);
  const phone = phones.find((p) => p.group !== 'thai') ?? phones[0];
  if (phone) return phone;

  if (scripts.length) return { group: 'foreign', why: 'Wrote in another language' };
  return { group: 'unknown', why: 'Nothing recorded says which language' };
}

// ─── whom it goes to ──────────────────────────────────────────────────────────────────────────

export interface Person { id: string; name: string }

export interface Choice {
  group: GroupKey;
  /** Null: nobody can be given it (no person for the group and nobody in the team can take leads). */
  employeeId: string | null;
  /** True when it was shared across the team rather than given to the group's own person. */
  shared: boolean;
  /** Why the usual answer was not given, when it was not. */
  note: string | null;
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The fairness rule of a shared lead: to whoever has the FEWEST online leads that arrived in the last
 * 30 days and are theirs now (`load`); a tie goes to the name first in the alphabet, then the smaller
 * id. The same leads and counts always give the same person, and a batch is spread one by one because
 * every lead given adds one to its person's count (plan).
 */
export function shareChoice(team: Person[], load: ReadonlyMap<string, number>): Person | null {
  return [...team].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0)
    || order(a.name.trim().toLowerCase(), b.name.trim().toLowerCase()) || order(a.id, b.id))[0] ?? null;
}

/**
 * A group's own person when it has one who can be given leads; otherwise shared across the team.
 * `people` is everybody who may be given leads now (active, selling, with a login).
 */
export function chooseSeller(group: GroupKey, rules: LeadRules, people: ReadonlyMap<string, Person>, load: ReadonlyMap<string, number>): Choice {
  const target = rules.targets[group];
  if (target && people.has(target)) return { group, employeeId: target, shared: false, note: null };
  const team = rules.team.map((id) => people.get(id)).filter((p): p is Person => !!p);
  const pick = shareChoice(team, load);
  if (!pick) return { group, employeeId: null, shared: true, note: 'Nobody in the online team can be given leads' };
  return { group, employeeId: pick.id, shared: true, note: target ? `The person set for ${groupLabel(group)} leads cannot be given leads now` : null };
}

export interface Planned extends Choice { leadId: string; why: string }

/** Every lead of a batch, in the order given (oldest first), each one counted before the next is chosen. */
export function plan(
  leads: Array<{ id: string; evidence: LeadEvidence }>, rules: LeadRules, people: ReadonlyMap<string, Person>, load: ReadonlyMap<string, number>,
): Planned[] {
  const counts = new Map(load);
  return leads.map((l) => {
    const d = detectGroup(l.evidence);
    const c = chooseSeller(d.group, rules, people, counts);
    if (c.employeeId) counts.set(c.employeeId, (counts.get(c.employeeId) ?? 0) + 1);
    return { ...c, leadId: l.id, why: d.why };
  });
}

/** The words the customer's history keeps for a lead the rules gave (the `rule` of its `assign` entry). */
export function ruleName(c: Pick<Choice, 'group' | 'shared'>): string {
  return c.shared ? `${groupLabel(c.group)}, shared across the online team` : groupLabel(c.group);
}

/**
 * The person to show already chosen for a group before any rules are saved: the only one who may be
 * given leads and is called `first` (first name or nickname). Shown, never saved, until a manager saves.
 */
export function onlyOneCalled(people: Array<Person & { nickname?: string | null }>, first: string): string | null {
  const want = first.trim().toLowerCase();
  const hits = people.filter((p) => p.name.trim().toLowerCase().split(/\s+/)[0] === want || (p.nickname ?? '').trim().toLowerCase() === want);
  return hits.length === 1 ? hits[0].id : null;
}

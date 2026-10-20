/**
 * Customer budget as a range (owner, 2026-09-29).
 *
 * Budget used to be free text, and the 43 customers who had one showed it seven different ways —
 * "2000000", "5 MB", "3M THB", "THB 15M", "6-7 MB", "30 million", "$300-500K". It is now one of the
 * ranges below, in millions of baht. The owner set the five middle ranges; "Under 2 MB" and "22 MB +"
 * cover what falls outside them.
 *
 * A value exactly on an edge belongs to the HIGHER range (owner): 5M is "5–8 MB", 8M is "8–13 MB".
 *
 * `parseBudget` converts old free text into a range only when the meaning is clear. Anything else —
 * another currency, no unit on a small number, a range that spans two ranges, stray letters — returns
 * null with a reason, and is left exactly as typed for a person to decide.
 *
 * Three live values still read as typed: `5000` (no unit, so 5 thousand and 5 million are both
 * readings and they differ by 1,000x), `$300-500K` (another currency) and `F323` (not a number at
 * all — it looks like a unit code entered in the wrong field). The owner's decision (2026-10-08) is
 * to LEAVE THEM: three records do not justify special conversion logic, and a rule invented for
 * three rows would then apply to every row after them. So this is settled, not a backlog item —
 * they are corrected by editing the record, if anyone ever cares to.
 */

export const BUDGET_BANDS = [
  'Under 2 MB',
  '2–5 MB',
  '5–8 MB',
  '8–13 MB',
  '13–18 MB',
  '18–22 MB',
  '22 MB +',
] as const;
export type BudgetBand = (typeof BUDGET_BANDS)[number];

/** Range edges in millions of baht. */
const EDGES = [2, 5, 8, 13, 18, 22];

export function isBudgetBand(v: unknown): v is BudgetBand {
  return typeof v === 'string' && (BUDGET_BANDS as readonly string[]).includes(v);
}

/** The range an amount in millions of baht falls into (an amount on an edge goes up). */
export function bandOfMillions(millions: number): BudgetBand {
  let i = 0;
  while (i < EDGES.length && millions >= EDGES[i]) i++;
  return BUDGET_BANDS[i];
}

export interface ParsedBudget {
  band: BudgetBand | null;
  /** Why it could not be converted — shown to the owner in the list of values left as typed. */
  why?: string;
}

const OTHER_CURRENCY = /\$|usd|us\s*dollar|€|eur\b|euro|£|gbp|pound|rmb|cny|yuan|¥|aud|rub/i;
// Words that only say "baht" or "million" — anything else left over means the text is not just an amount.
const UNIT_WORDS = /millions?|mil|mn|mb|thb|baht|ล้าน|บาท|m/gi;

export function parseBudget(raw: string | null | undefined): ParsedBudget {
  const text = (raw ?? '').trim();
  if (!text) return { band: null, why: 'empty' };
  if (isBudgetBand(text)) return { band: text };
  if (OTHER_CURRENCY.test(text)) return { band: null, why: 'not in baht' };

  const s = text.toLowerCase().replace(/,/g, '');
  const nums = (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (!nums.length) return { band: null, why: 'no amount' };
  if (nums.length > 2) return { band: null, why: 'more than one amount' };

  const rest = s.replace(/\d+(?:\.\d+)?/g, ' ').replace(/[-–—~.\s]/g, '');
  const millionsWord = /m|ล้าน/.test(rest);
  if (/[\p{L}]/u.test(rest.replace(UNIT_WORDS, ''))) return { band: null, why: 'not only an amount' };

  let millions: number[];
  if (millionsWord) {
    millions = nums;
    if (millions.some((m) => m <= 0 || m > 1000)) return { band: null, why: 'amount out of range' };
  } else {
    // No unit: only a full baht figure is unambiguous. "5" or "5000" could mean anything.
    if (nums.some((n) => n < 100_000)) return { band: null, why: 'no unit, too small to be baht' };
    millions = nums.map((n) => n / 1_000_000);
  }

  const bands = [...new Set(millions.map(bandOfMillions))];
  if (bands.length > 1) return { band: null, why: 'spans two ranges' };
  return { band: bands[0] };
}

/**
 * Old budgets the rules above cannot read on their own, and the range each one goes to. Keyed by the
 * exact text that was typed (trimmed). Reviewed value by value with the owner on 2026-09-29 before the
 * one-time conversion; anything not listed here and not readable by `parseBudget` stays as typed.
 */
export const REVIEWED_OLD_BUDGETS: Readonly<Record<string, BudgetBand>> = {
  '2.6': '2–5 MB',        // a bare small number is millions
  '3.5': '2–5 MB',
  '4': '2–5 MB',
  '3 450 000': '2–5 MB',  // 3,450,000 written with spaces
  '3M up': '2–5 MB',      // "3 million and up" — filed by its lower end
};

/** The range an old budget converts to in the one-time conversion, or null to leave it as typed. */
export function conversionBand(raw: string | null | undefined): BudgetBand | null {
  const text = (raw ?? '').trim();
  return REVIEWED_OLD_BUDGETS[text] ?? parseBudget(text).band;
}

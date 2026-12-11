/**
 * What "Show deals by" means on the Leads board, the Online Pipeline and their report (owner,
 * 2026-12-08, 56.jpg: "the data not showing ... when we search something and also dates").
 *
 * The menu sent `dateField=''` for "Any date", and the server read it with `?? 'created'`. An empty
 * string is not nullish, so "Any date" quietly filtered on the deal row's own `createdAt` - one date
 * of several, and on the Online Pipeline the least useful one: an online customer arrives days before
 * a deal row is made for them, so a day picked by when the customer came in found nothing. The
 * report sent `dateField || 'created'` for the same menu choice and so answered a different question
 * from the board beside it. "Deal date" filtered `bookingDate`, which a deal made here never sets.
 *
 * Each option now has one meaning, named after what the card or the deal window shows:
 *   any       anything below happened in the range - the default, and what "Any date" says;
 *   created   the customer came in (the linked customer's created date; a deal with no customer
 *             uses its own) - unchanged;
 *   added     the deal was put on the board - the card's "Added";
 *   activity  somebody worked on it: an edit, a report, a note, a visit, a call, a follow-up;
 *   stage     it last moved stage;
 *   expected  its hold ends (`expireDate`, "Hold until" in the deal window);
 *   deal      the booking date. Only imported deals carry one, so the menu no longer offers it; the
 *             value is still read so an old link answers as it did.
 *
 * Pure: the ids are looked up by board-dates.ts and handed in.
 */
export const DATE_OPTIONS = ['any', 'created', 'added', 'activity', 'stage', 'expected', 'deal'] as const;
export type DateOption = (typeof DATE_OPTIONS)[number];

/** Blank, missing or unknown is "Any date": the menu's first choice, and the one the board shows. */
export function parseDateOption(value?: string | null): DateOption {
  const v = String(value ?? '').trim();
  return (DATE_OPTIONS as readonly string[]).includes(v) ? (v as DateOption) : 'any';
}

/** Which lookups an option needs, so a plain column filter costs no extra query. */
export const needsLeadsCreated = (o: DateOption) => o === 'any' || o === 'created';
export const needsActivity = (o: DateOption) => o === 'any' || o === 'activity';

/** The ids found in the range by board-dates.ts. */
export interface DateIds {
  /** Customers created in the range. */
  leadsCreated: string[];
  /** Deals somebody worked on in the range (their own audit rows, holding follow-ups, visits). */
  dealsWorked: string[];
  /** Customers somebody worked on in the range (records, visits, calls, conversations, edits). */
  leadsWorked: string[];
}

type Range = { gte?: Date; lt?: Date };
type Clause = Record<string, unknown>;

/**
 * The date condition, in the two shapes the board uses: `set` goes on the top level of the `where`
 * (a single column, as it always has), `and` is pushed into its `AND`.
 *
 * `range` is the day keys (for the `@db.Date` columns), `instants` the Bangkok day as timestamps.
 */
export function dateCondition(option: DateOption, range: Range, instants: Range, ids: DateIds): { set?: Clause; and?: Clause } {
  const customerCameIn: Clause[] = [
    ...(ids.leadsCreated.length ? [{ leadId: { in: ids.leadsCreated } }] : []),
    { AND: [{ leadId: null }, { createdAt: instants }] },
  ];
  const workedOn: Clause[] = [
    ...(ids.dealsWorked.length ? [{ id: { in: ids.dealsWorked } }] : []),
    ...(ids.leadsWorked.length ? [{ leadId: { in: ids.leadsWorked } }] : []),
    { stageChangedAt: instants },
    { holdNoteAt: instants },
  ];
  switch (option) {
    case 'created': return { and: { OR: customerCameIn } };
    case 'added': return { set: { createdAt: instants } };
    case 'stage': return { set: { stageChangedAt: instants } };
    case 'expected': return { set: { expireDate: range } };
    case 'deal': return { set: { bookingDate: range } };
    case 'activity': return { and: { OR: workedOn } };
    case 'any':
    default:
      return { and: { OR: [...customerCameIn, { createdAt: instants }, ...workedOn] } };
  }
}

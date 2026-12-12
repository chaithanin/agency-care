/**
 * Office Visit - the Old Customer report (owner, 2026-12-03).
 *
 * A Walk-in Customer visit already asks "New Customer or Old Customer?" (`customerKind`, new |
 * existing). For an old customer the form now asks four more things: which unit they bought, why
 * they came, what happened, and whether somebody has to follow up.
 *
 * It is an enhancement of the office visit, not a second record of it, so it reuses what the visit
 * already stores wherever the meaning is the same:
 *
 *   Visit Type          `purpose`'s first token stays `old_customer` (Walk-in Customer)
 *   New / Old           `customerKind` = new | existing - unchanged, CRM 360 already splits on it
 *   Purchased unit      `bookingId` - "the deal this visit belongs to". The deal page, the deal
 *                       link on the Office Visits report and the deal sync all read it already.
 *   Visit report        `note` - what the visit was about. Every history screen already shows it.
 *   Follow-up details   `nextAction`   } the visit's Next Plan, which the calendar already shows
 *   Follow-up date      `nextVisitDate`}
 *
 * Four columns are new, because nothing held them: the purposes (a fixed list, stored as keys so
 * they can be counted), the text for "Other", whether a follow-up is needed (null = never asked,
 * which is every visit before this), and who is responsible for it.
 *
 * The rule the rest of the visit already follows applies here too: a field the form hides is
 * CLEARED on the server, not merely hidden. A visit that stops being an old-customer visit loses its
 * old-customer purposes, and a "No follow-up" visit loses its follow-up.
 *
 * No I/O here.
 */
import { MERGED_STAGE, LEGACY_STAGES } from '../common/report-status-stage';
import { holdingSideOf } from '../deals/holding-bucket.rules';
import { clean } from '../integrations/mango-re/mango-sales.rules';
import { indexMango, matchDeal } from '../integrations/mango-re/deal-match.rules';

/** Why an old customer came in. Order is the order the form shows them. */
export const OLD_CUSTOMER_PURPOSES = [
  { key: 'make_payment', label: 'Make Payment' },
  { key: 'sign_contract', label: 'Sign Contract' },
  { key: 'construction_progress', label: 'See Construction Progress' },
  { key: 'documents', label: 'Document / Contract Related' },
  { key: 'meet_staff', label: 'Meet Sales / Agency Staff' },
  { key: 'inspection', label: 'Property Inspection' },
  { key: 'ask_property', label: 'Ask About Property / Project' },
  { key: 'other', label: 'Other' },
] as const;

export type OldCustomerPurpose = (typeof OLD_CUSTOMER_PURPOSES)[number]['key'];
export const OLD_CUSTOMER_PURPOSE_KEYS: readonly string[] = OLD_CUSTOMER_PURPOSES.map((p) => p.key);

export const OTHER_PURPOSE_MAX = 200;

export function oldCustomerPurposeLabel(key: string): string {
  return OLD_CUSTOMER_PURPOSES.find((p) => p.key === key)?.label ?? key;
}

/** The Visit Type token of a stored `purpose` string: its first token. */
export function entryTokenOf(purpose: string | null | undefined): string {
  return String(purpose ?? '').split(',')[0]?.trim() ?? '';
}

/**
 * Is this an old-customer Walk-in visit? Walk-in Customer AND Old Customer - the two answers the
 * form already asks for. Only those visits carry the old-customer report.
 */
export function isOldCustomerVisit(v: { purpose?: string | null; customerKind?: string | null }): boolean {
  return entryTokenOf(v.purpose) === 'old_customer' && v.customerKind === 'existing';
}

/** "yes" / true → true, "no" / false → false, anything else → null (not answered). */
export function toFollowUpRequired(v: unknown): boolean | null {
  if (v === true || v === 'true' || v === 'yes') return true;
  if (v === false || v === 'false' || v === 'no') return false;
  return null;
}

function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

/** The fields this report reads, as they will be AFTER the save (dto over the stored row). */
export type OldCustomerInput = {
  purpose?: string | null;
  customerKind?: string | null;
  customerPurposes?: unknown;
  customerPurposeOther?: unknown;
  followUpRequired?: unknown;
  followUpResponsibleId?: unknown;
  nextAction?: unknown;
  nextVisitDate?: unknown;
};

/**
 * What to write for the old-customer report, or the sentence that says why it cannot be saved.
 *
 * The patch always names the four new columns, so an UPDATE that turns an old-customer visit into
 * something else clears them. It names the follow-up fields only when the answer is No - then they
 * are cleared too - because on any other visit they are the ordinary Next Plan and not ours to touch.
 */
export function oldCustomerPatch(eff: OldCustomerInput): { patch: Record<string, unknown>; error: string | null } {
  if (!isOldCustomerVisit(eff)) {
    return {
      patch: { customerPurposes: [], customerPurposeOther: null, followUpRequired: null, followUpResponsibleId: null },
      error: null,
    };
  }

  const raw = Array.isArray(eff.customerPurposes) ? eff.customerPurposes.map(text).filter(Boolean) : [];
  const unknown = raw.filter((k) => !OLD_CUSTOMER_PURPOSE_KEYS.includes(k));
  if (unknown.length) return { patch: {}, error: `Unknown purpose of visit: ${unknown.join(', ')}` };
  // the list's own order, once each - so two visits with the same purposes store the same array
  const purposes = OLD_CUSTOMER_PURPOSE_KEYS.filter((k) => raw.includes(k));

  let other: string | null = null;
  if (purposes.includes('other')) {
    other = text(eff.customerPurposeOther);
    if (!other) return { patch: {}, error: 'Please describe the other purpose of the visit.' };
    if (other.length > OTHER_PURPOSE_MAX) {
      return { patch: {}, error: `The other purpose can be at most ${OTHER_PURPOSE_MAX} characters.` };
    }
  }

  const patch: Record<string, unknown> = { customerPurposes: purposes, customerPurposeOther: other };
  const followUp = toFollowUpRequired(eff.followUpRequired);
  patch.followUpRequired = followUp;

  if (followUp === false) {
    // No follow-up: nothing of one may stay behind, or the calendar shows a plan nobody has.
    Object.assign(patch, { followUpResponsibleId: null, nextAction: null, nextVisitDate: null, nextPlanStatus: null });
  } else if (followUp === true) {
    const missing = [
      !text(eff.nextAction) && 'the follow-up details',
      !text(eff.followUpResponsibleId) && 'who is responsible',
      !text(eff.nextVisitDate) && 'the follow-up date',
    ].filter(Boolean) as string[];
    if (missing.length) {
      const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0];
      return { patch: {}, error: `A follow-up needs ${list}.` };
    }
    patch.followUpResponsibleId = text(eff.followUpResponsibleId);
  } else {
    // Never answered (a visit from before this form, or another client): left as it is.
    patch.followUpResponsibleId = text(eff.followUpResponsibleId) || null;
  }
  return { patch, error: null };
}

/**
 * Is the visit's report complete? Decides Pending vs Completed - the status is never chosen by a
 * button.
 *
 * Every visit: at least one purpose and the discussion / visit report. Every visit except an old
 * customer's also needs a Result. An old customer's Visit Report is where "actions taken, payment
 * details, contract updates" are written, so a separate Result would be the same sentence twice -
 * and their purposes come from the old-customer list (or, on a visit from before it, the old one).
 */
export function reportComplete(
  v: { purpose?: string | null; customerKind?: string | null; customerPurposes?: unknown; note?: string | null; result?: string | null },
  entryKeys: readonly string[],
): boolean {
  const generic = String(v.purpose ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    .filter((t) => !entryKeys.includes(t));
  const hasNote = !!text(v.note);
  if (isOldCustomerVisit(v)) {
    const own = Array.isArray(v.customerPurposes) ? v.customerPurposes.filter((k) => !!text(k)) : [];
    return (own.length >= 1 || generic.length >= 1) && hasNote;
  }
  return generic.length >= 1 && hasNote && !!text(v.result);
}

/**
 * What a visit that is not Completed still lacks, in words - so the list says WHY it is pending
 * (owner, 2026-12-10: "Lennie already made the report but it still shows as pending").
 *
 * Same fields as `reportComplete`. When every one of them is written and the visit is still open,
 * what it lacks is its follow-up: since 2026-12-08 the save that finishes a report also needs the
 * follow-up day and time (visit-follow-up.rules.ts), unless an old customer answered "No follow-up".
 * With both already there, saving the report again finishes it. A Completed visit lacks nothing.
 */
export function reportMissing(
  v: {
    status?: string | null; purpose?: string | null; customerKind?: string | null; customerPurposes?: unknown;
    note?: string | null; result?: string | null; followUpRequired?: boolean | null;
    nextVisitDate?: Date | string | null; nextVisitTime?: string | null;
  },
  entryKeys: readonly string[],
): string[] {
  if (v.status === 'completed') return [];
  const generic = String(v.purpose ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    .filter((t) => !entryKeys.includes(t));
  const out: string[] = [];
  if (isOldCustomerVisit(v)) {
    const own = Array.isArray(v.customerPurposes) ? v.customerPurposes.filter((k) => !!text(k)) : [];
    if (!own.length && !generic.length) out.push('purpose');
    if (!text(v.note)) out.push('visit report');
  } else {
    if (!generic.length) out.push('purpose');
    if (!text(v.note)) out.push('visit report');
    if (!text(v.result)) out.push('result');
  }
  if (out.length) return out;
  // Every part is written: what is left is the follow-up, or only the save that finishes it.
  if (isOldCustomerVisit(v) && v.followUpRequired === false) return ['save again to finish'];
  const hasDate = !!v.nextVisitDate && !(v.nextVisitDate instanceof Date && Number.isNaN(v.nextVisitDate.getTime()));
  const hasTime = !!text(v.nextVisitTime);
  if (!hasDate) return [hasTime ? 'follow-up date' : 'follow-up date and time'];
  return [hasTime ? 'save again to finish' : 'follow-up time'];
}

// ── The purchased unit ───────────────────────────────────────────────────────

export type PurchaseStatus = 'purchased' | 'reserved';

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  purchased: 'Purchased',
  reserved: 'Reserved',
};

/** Legacy stage keys that meant Reservation before the Holding / Reservation merge. */
const LEGACY_RESERVATION_KEYS = Object.entries(LEGACY_STAGES)
  .filter(([, v]) => v.subStatus === 'reservation')
  .map(([k]) => k);

/**
 * Which of a customer's deals count as a unit they bought.
 *
 *  - purchased: the deal reached a won stage, or was converted to a Sold Deal (`soldAt`).
 *  - reserved:  the deal is on the Reservation side of Holding / Reservation - money is down and the
 *               contract is next, which is exactly the "Sign Contract" visit.
 *  - Holding is NOT a purchase: it is a unit kept aside for a customer who has not paid.
 *  - A lost (cancelled) deal never counts, even one that was sold before it was cancelled.
 */
export function purchaseStatusOf(
  d: { status?: string | null; subStatus?: string | null; soldAt?: Date | string | null },
  won: ReadonlySet<string>,
  lost: ReadonlySet<string>,
): PurchaseStatus | null {
  const status = d.status ?? '';
  if (lost.has(status)) return null;
  if (won.has(status) || d.soldAt) return 'purchased';
  if (holdingSideOf(status, d.subStatus) === 'reservation') return 'reserved';
  return null;
}

/** The same rule as `purchaseStatusOf`, as a WHERE clause, so the list is filtered in the database. */
export function purchasedDealWhere(wonKeys: string[], lostKeys: string[]): Record<string, unknown> {
  return {
    deletedAt: null,
    AND: [
      {
        OR: [
          ...(wonKeys.length ? [{ status: { in: wonKeys } }] : []),
          { soldAt: { not: null } },
          { status: MERGED_STAGE, subStatus: 'reservation' },
          ...(LEGACY_RESERVATION_KEYS.length ? [{ status: { in: LEGACY_RESERVATION_KEYS } }] : []),
        ],
      },
      ...(lostKeys.length ? [{ status: { notIn: lostKeys } }] : []),
    ],
  };
}

/** The words of a search, and their digits for a phone number typed with dashes or spaces. */
export function searchWords(q: string | null | undefined): { word: string; digits: string | null }[] {
  return String(q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6).map((word) => {
    const digits = word.replace(/\D/g, '');
    return { word, digits: digits.length >= 4 && digits !== word ? digits : null };
  });
}

/**
 * The projects a deal was only INTERESTED in, cleaned for display: trimmed, blanks dropped, each once.
 *
 * Production, 2026-12-03: 28 of the 30 latest bought/reserved deals had no project and no unit on
 * the deal, so the picker read "Project not recorded" for almost every customer. 10 of them still
 * carried `interestedProjects` - the hint the deal board and CRM 360 already show. It is shown only
 * when the deal has no project of its own, and always as "Interested: ...", never as the project
 * bought: a deal can list several (e.g. "Love It, Harmonia, Marina Golden Bay").
 */
export function interestedOnly(list: string[] | null | undefined): string[] {
  return [...new Set((list ?? []).map((p) => String(p ?? '').trim()).filter(Boolean))];
}

/** How one purchased unit reads in the picker and on the report. */
export function purchasedUnitLabel(u: {
  projectName?: string | null; interestedProjects?: string[] | null; unit?: string | null; propertyType?: string | null;
}): string {
  const interested = u.projectName ? [] : interestedOnly(u.interestedProjects);
  return [
    u.projectName || (interested.length ? `Interested: ${interested.join(', ')}` : 'Project not recorded'),
    u.unit ? `Unit ${u.unit}` : 'Unit not recorded',
    u.propertyType || null,
  ].filter(Boolean).join(' · ');
}

/** One purchased unit, as the Office Visit form offers it and the report shows it. */
export type PurchasedUnitView = {
  /**
   * The deal's id for a deal. For a sale that exists only in Mango it is the picker's key for that
   * sale (`mango:<maincode>:<docno>`, see `mangoKeyOf`): the form sends it back as it sends a deal id,
   * and the save turns it into the visit's unit text - it is never written to `bookingId`.
   */
  bookingId: string;
  /** The deal's booking number; for a Mango sale its contract number, else its booking number. */
  bookingNo: string;
  leadId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  projectName: string | null;
  /** Only when the deal has no project: the projects it was interested in. Never the project bought. */
  interestedProjects: string[];
  unit: string | null;
  building: string | null;
  floor: string | null;
  propertyType: string | null;
  purchaseStatus: PurchaseStatus | null;
  purchaseStatusLabel: string | null;
  label: string;
  /** The deal was deleted since - or, for a Mango sale, it is no longer in the Mango copy. */
  dealDeleted: boolean;
  /** Where the unit was found: a deal entered here, or a sale only Mango has. */
  source: 'deal' | 'mango';
};

// ── Whose units: the visit's customer (2026-12-10) ───────────────────────────
//
// "The purchased-unit dropdown does not find the customer's unit." It searched deals only, only the
// ones the person recording the visit is on, and with an empty search only the deals filed under the
// visit's lead. The people who record an old customer's visit are usually not the seller on that deal
// (the customer walks into the office), the same person is often on two lead records, a deal can have
// no lead at all, and a good share of sales exist only in Mango. Each of those showed an empty list.
//
// The rule now: whoever records a visit for a customer may see the units sold to THAT customer -
// recognised by the lead the visit names, by an exact phone number, or by the exact name (titles and
// word order aside). Recognising is not searching: a name has to be the customer's whole name, so a
// person who is not management cannot list other customers' units by typing part of a name.

/** Leading titles: English, the "K." / "Khun" the team writes, and Thai (often written joined on). */
const NAME_TITLE = /^(?:(?:mr|mrs|ms|miss|mister|madam|dr|khun|kh|k)\.\s*|(?:mr|mrs|ms|miss|mister|madam|dr|khun)\s+|(?:นางสาว|นาง|นาย|คุณ|น\.ส\.)\s*)/i;

/** What a form fills in when nobody typed a name - never anybody's identity. */
const PLACEHOLDER_NAMES = ['walk-in customer', 'walk in customer', 'walk-in', 'customer', 'unknown', 'guest'];

/**
 * A customer's name as a comparable key: no title, no bracketed nickname, no punctuation, lower case,
 * the words in a fixed order ("ZHURAVLEV GLEB" is "Mr. Gleb Zhuravlev"). Deliberately not fuzzy - a
 * near match is a different person until somebody says otherwise. '' when there is nothing to compare:
 * under three letters, or a placeholder such as "Walk-in customer".
 *
 * Thai vowels and tone marks are Unicode marks (`\p{M}`), so they are kept with the letters.
 */
export function customerNameKey(raw: unknown): string {
  let s = clean(raw).replace(/\([^)]*\)/g, ' ').trim();
  if (PLACEHOLDER_NAMES.includes(s.toLowerCase())) return '';
  let before = '';
  while (before !== s) { before = s; s = s.replace(NAME_TITLE, '').trim(); }
  const words = s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const key = [...words].sort().join(' ');
  return key.replace(/\s/g, '').length >= 3 ? key : '';
}

/**
 * A phone number as a comparable key: its digits, with Thailand's country code read as the leading 0
 * ("+66 81 234 5678" is "081-234-5678"). '' under eight digits - too short to be one person's number.
 */
export function phoneKey(raw: unknown): string {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('66') && d.length >= 10) d = `0${d.slice(2)}`;
  return d.length >= 8 ? d : '';
}

/** The visit's customer, as the picker recognises them. */
export interface CustomerAnchor {
  /** The lead the visit names, and the other lead records of the same person. */
  leadIds: string[];
  nameKeys: string[];
  phoneKeys: string[];
}

export function anchorOf(people: { name?: unknown; phones?: unknown[] }[], leadIds: (string | null | undefined)[] = []): CustomerAnchor {
  return {
    leadIds: [...new Set(leadIds.filter(Boolean) as string[])],
    nameKeys: [...new Set(people.map((p) => customerNameKey(p.name)).filter(Boolean))],
    phoneKeys: [...new Set(people.flatMap((p) => (p.phones ?? []).map(phoneKey)).filter(Boolean))],
  };
}

export function anchorIsEmpty(a: CustomerAnchor): boolean {
  return !a.leadIds.length && !a.nameKeys.length && !a.phoneKeys.length;
}

/**
 * Is this person the visit's customer?
 *
 *  - the same lead, or the same phone number: yes.
 *  - the same name: yes, unless both sides have a phone and the numbers differ - two "Mr. Sun"s with
 *    two numbers are two customers. Only where a name may count at all (`nameCounts`): a deal filed
 *    under a lead belongs to that lead's customer, so for a deal the name counts only when it has no
 *    lead; the lead records themselves, and Mango (which keeps no phone), are matched by name.
 */
export function isAnchorCustomer(
  p: { leadId?: string | null; name?: unknown; phones?: unknown[] },
  a: CustomerAnchor,
  nameCounts: boolean,
): boolean {
  if (p.leadId && a.leadIds.includes(p.leadId)) return true;
  const phones = (p.phones ?? []).map(phoneKey).filter(Boolean);
  if (phones.some((k) => a.phoneKeys.includes(k))) return true;
  if (!nameCounts) return false;
  const name = customerNameKey(p.name);
  if (!name || !a.nameKeys.includes(name)) return false;
  return !(phones.length && a.phoneKeys.length);
}

/**
 * What the database is asked first, before the exact comparison above is made in memory: the longest
 * word of each name (a stored name carries a title and punctuation the key does not), and the last
 * four digits of each phone (a stored phone carries dashes and spaces; four digits in a row survive
 * every way it is written).
 */
export function anchorPrefilter(a: CustomerAnchor): { nameWords: string[]; phoneTails: string[] } {
  const nameWords = a.nameKeys
    .map((k) => k.split(' ').sort((x, y) => y.length - x.length)[0])
    .filter((w): w is string => !!w && w.length >= 3);
  return {
    nameWords: [...new Set(nameWords)],
    phoneTails: [...new Set(a.phoneKeys.map((k) => k.slice(-4)))],
  };
}

/**
 * A search word that is a building letter and a room ("B320", "A-1203", "c 114"), split - the unit
 * master and Mango keep the building apart from the room, so the whole word matched neither.
 */
export function roomSplit(word: string): { building: string; room: string } | null {
  const m = String(word ?? '').trim().match(/^([a-z]{1,3})\s*[-/]?\s*(\d{2,})$/i);
  return m ? { building: m[1], room: m[2] } : null;
}

// ── Sales that exist only in Mango ───────────────────────────────────────────

/** The Mango fields a purchased unit is read from. */
export type MangoSaleForUnit = {
  maincode: string; docno: string;
  bookNumber: string | null; contractNumber: string | null;
  projectName: string | null; unitCode: string | null; room: string | null; building: string | null; roomType: string | null;
  customerName: string | null; saleName: string | null;
  bookDate: Date | null; contractDate: Date | null; transferDate: Date | null;
  cancelled: boolean;
};

export type MangoRef = { maincode: string; docno: string };

export const MANGO_KEY_PREFIX = 'mango:';

/** The picker's key for a Mango sale. `maincode` + `docno` is Mango's own unique key. */
export function mangoKeyOf(r: MangoRef): string {
  return `${MANGO_KEY_PREFIX}${r.maincode}:${r.docno}`;
}

export function parseMangoKey(v: unknown): MangoRef | null {
  const s = typeof v === 'string' ? v : '';
  if (!s.startsWith(MANGO_KEY_PREFIX)) return null;
  const rest = s.slice(MANGO_KEY_PREFIX.length);
  const i = rest.indexOf(':');
  if (i <= 0 || i === rest.length - 1) return null;
  return { maincode: rest.slice(0, i), docno: rest.slice(i + 1) };
}

/**
 * Mango's word for how far a sale got. A row in Mango is at least booked - money is down, which is
 * what `purchaseStatusOf` calls reserved; a signed contract or a transfer is a purchase. A cancelled
 * transaction is not a sale (mango-sales.rules), so it is not a unit the customer owns.
 */
export function mangoPurchaseStatusOf(r: Pick<MangoSaleForUnit, 'cancelled' | 'contractDate' | 'transferDate'>): PurchaseStatus | null {
  if (r.cancelled) return null;
  return r.contractDate || r.transferDate ? 'purchased' : 'reserved';
}

/**
 * The room as the team writes it: a building code joined on ("B320"), a building name apart
 * ("อาคาร A 909"), else Mango's unit code.
 */
export function mangoUnitOf(r: Pick<MangoSaleForUnit, 'building' | 'room' | 'unitCode'>): string | null {
  const room = clean(r.room);
  const building = clean(r.building);
  if (room) return building ? `${building}${/^[a-z0-9]{1,3}$/i.test(building) ? '' : ' '}${room}` : room;
  return clean(r.unitCode) || null;
}

/**
 * May this person see this Mango sale in the picker? Management sees every sale; anybody else sees
 * the visit's customer's (Mango keeps no phone, so by the exact name) and their own sales - the
 * seller resolved the way imported sales are credited (`resolveSeller`), passed in as `sellerId`.
 */
export function mangoSaleVisible(
  r: Pick<MangoSaleForUnit, 'customerName'>, anchor: CustomerAnchor,
  who: { everyDeal: boolean; userId: string; sellerId: string | null },
): boolean {
  if (who.everyDeal) return true;
  if (who.sellerId && who.sellerId === who.userId) return true;
  return isAnchorCustomer({ name: r.customerName }, anchor, true);
}

/** A Mango sale as a purchased unit. Labelled as Mango's, so nobody takes it for a deal entered here. */
export function mangoUnitView(r: MangoSaleForUnit): PurchasedUnitView {
  const purchaseStatus = mangoPurchaseStatusOf(r);
  const view = {
    bookingId: mangoKeyOf(r),
    bookingNo: clean(r.contractNumber) || clean(r.bookNumber) || clean(r.docno),
    leadId: null,
    customerName: clean(r.customerName) || null,
    customerPhone: null,
    projectName: clean(r.projectName) || null,
    interestedProjects: [] as string[],
    unit: mangoUnitOf(r),
    building: clean(r.building) || null,
    floor: null,
    propertyType: clean(r.roomType) || null,
    purchaseStatus,
    purchaseStatusLabel: purchaseStatus ? PURCHASE_STATUS_LABEL[purchaseStatus] : null,
    dealDeleted: false,
    source: 'mango' as const,
  };
  return { ...view, label: `${purchasedUnitLabel(view)} · Mango` };
}

/**
 * A Mango sale that is the same sale as a deal in the list is shown once, as the deal: the deal is
 * what a visit links to, and the deal board already reconciles it against Mango. The match is the one
 * Closed Deals uses (`matchDeal`) - contract number, then project and unit - read only for WHICH row;
 * the money comparison it also makes is beside the point here.
 */
export function mangoNotOnADeal<M extends MangoSaleForUnit>(
  rows: M[],
  deals: Pick<PurchasedUnitView, 'bookingId' | 'bookingNo' | 'projectName' | 'unit' | 'customerName'>[],
): M[] {
  if (!rows.length || !deals.length) return rows;
  const index = indexMango(rows);
  const health = { connected: true, rows: rows.length };
  const taken = new Set<string>();
  for (const d of deals) {
    const m = matchDeal({ id: d.bookingId, bookingNo: d.bookingNo, projectName: d.projectName, unit: d.unit, customerName: d.customerName, value: 0 }, index, health);
    if (m.maincode && m.docno) taken.add(`${m.maincode}|${m.docno}`);
  }
  return rows.filter((r) => !taken.has(`${r.maincode}|${r.docno}`));
}

/** The visit's customer's units first, then the rest as found; each once, at most `limit`. */
export function customerFirst(views: PurchasedUnitView[], isCustomer: (v: PurchasedUnitView) => boolean, limit: number): PurchasedUnitView[] {
  const seen = new Set<string>();
  const ordered = [...views.filter(isCustomer), ...views.filter((v) => !isCustomer(v))];
  const out: PurchasedUnitView[] = [];
  for (const v of ordered) {
    if (seen.has(v.bookingId)) continue;
    seen.add(v.bookingId);
    out.push(v);
    if (out.length >= limit) break;
  }
  return out;
}

// ── Saving a Mango sale as the visit's unit ──────────────────────────────────
//
// `bookingId` is "the deal this visit belongs to": the deal page, the Office Visits report and the
// deal sync all read it as a deal id, and the deal sync MOVES the deal it names. A Mango sale has no
// deal, so it is never written there. It is written to the visit's own Unit (`unit_no`) as readable
// text that carries Mango's key at the end - "LOVE IT WONGAMAT B 320 [Mango MG1/BK6512001]" - so any
// screen that shows the unit shows something a person can read, and the report can find the sale again.

const MANGO_UNIT_REF = /\[Mango ([^/\]\s]+)\/([^\]]+)\]\s*$/;

/** The marker every stored Mango unit carries, for a filter that wants only those. */
export const MANGO_UNIT_MARK = '[Mango ';

export function mangoUnitNo(r: MangoSaleForUnit): string {
  const text = [clean(r.projectName), mangoUnitOf(r)].filter(Boolean).join(' ') || 'Unit not recorded';
  return `${text} [Mango ${r.maincode}/${r.docno}]`;
}

export function mangoRefOfUnitNo(unitNo: unknown): MangoRef | null {
  const m = typeof unitNo === 'string' ? unitNo.match(MANGO_UNIT_REF) : null;
  return m ? { maincode: m[1], docno: m[2].trim() } : null;
}

/** A visit's Mango unit whose sale has left the Mango copy: what was stored, marked as gone. */
export function storedMangoUnitView(unitNo: string, ref: MangoRef): PurchasedUnitView {
  const text = unitNo.replace(MANGO_UNIT_REF, '').trim();
  return {
    bookingId: mangoKeyOf(ref), bookingNo: ref.docno, leadId: null, customerName: null, customerPhone: null,
    projectName: null, interestedProjects: [], unit: text || null, building: null, floor: null, propertyType: null,
    purchaseStatus: null, purchaseStatusLabel: null, label: `${text || 'Unit not recorded'} · Mango`, dealDeleted: true, source: 'mango',
  };
}

/**
 * What a save does with the purchased unit, besides what it already did with a deal id.
 *
 *  - A Mango key that is not the one already stored: `bookingId` becomes null and the caller checks the
 *    sale and writes its unit text (`mango`). The one already stored is not re-judged, the same as a deal.
 *  - A Mango key on a visit that is not an old customer's: refused by name rather than written anywhere.
 *  - A visit holding a Mango unit that gets a deal, no unit, or stops being an old customer's: the Mango
 *    unit is cleared - the rule this report already follows for what the form no longer shows. Unless
 *    the client sent a Unit of its own, which is then its to keep.
 *
 * `undefined` in the result means "leave as it is".
 */
export function purchasedUnitWrite(p: {
  sent: unknown; sentProvided: boolean; storedUnitNo?: string | null; unitNoSent?: boolean; oldCustomer: boolean;
}): { bookingId?: null; unitNo?: null; mango?: MangoRef; error?: string } {
  const stored = mangoRefOfUnitNo(p.storedUnitNo);
  const chosen = p.sentProvided ? parseMangoKey(p.sent) : null;
  if (chosen) {
    if (!p.oldCustomer) return { error: 'A sale from Mango can only be the purchased unit of an old customer\'s visit.' };
    if (stored && stored.maincode === chosen.maincode && stored.docno === chosen.docno) return { bookingId: null };
    return { bookingId: null, mango: chosen };
  }
  if (stored && !p.unitNoSent && (p.sentProvided || !p.oldCustomer)) return { unitNo: null };
  return {};
}

/** Where one search word may match a Mango sale: its buyer, project, room, building or numbers. */
export function mangoWordWhere(w: { word: string }): Record<string, unknown> {
  const like = (v: string) => ({ contains: v, mode: 'insensitive' });
  const t = w.word;
  const split = roomSplit(t);
  return {
    OR: [
      { customerName: like(t) }, { projectName: like(t) }, { room: like(t) }, { unitCode: like(t) }, { building: like(t) },
      { bookNumber: like(t) }, { contractNumber: like(t) }, { docno: like(t) },
      ...(split ? [{ AND: [{ building: like(split.building) }, { room: like(split.room) }] }] : []),
    ],
  };
}

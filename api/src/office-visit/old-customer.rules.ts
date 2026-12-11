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

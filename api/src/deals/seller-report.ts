/**
 * The latest seller report on a pipeline card (2026-12-08: "in all pipeline please show the seller
 * report here, it need to be visible").
 *
 * The card already showed the latest office visit, so a deal whose customer never came to the office
 * - nearly every online lead - had nothing on it, however much its seller had written. A seller
 * reports on a customer in five places, and the newest of them is the report:
 *
 *   - the office visit (result, note or the customer's feedback)
 *   - a follow-up recorded on the deal while it is on hold
 *   - why the deal is still on hold
 *   - a note or a logged call on the customer (the deal's own note box writes here)
 *   - a conversation log on the customer
 *
 * An empty record is not a report: an office visit exists from the moment somebody walks in.
 * Every read fails soft. A card without a report is still a card; the board as a 500 is not.
 */
export type SellerReportKind = 'visit' | 'follow_up' | 'hold' | 'note' | 'conversation';
export interface SellerReport {
  kind: SellerReportKind;
  text: string;
  at: Date;
  /** The USER who wrote it. */
  byId: string | null;
}

/** Enough to read on the card; the deal has the rest. */
export const SELLER_REPORT_MAX = 400;

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function shortenReport(text: string, max = SELLER_REPORT_MAX): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** What was written on an office visit: our result first, then the note, then what the customer said. */
export function visitReportText(v: { result?: string | null; note?: string | null; feedback?: string | null }): string {
  return clean(v.result) || clean(v.note) || clean(v.feedback);
}

/** A customer note is free text; a logged call has an outcome and details. */
export function noteText(data: unknown): string {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const note = clean(d.note) || clean(d.message) || clean(d.text);
  if (note) return note;
  return [d.callOutcome, d.description, d.feedback].map(clean).filter(Boolean).join(' · ');
}

export function conversationText(c: { topic?: string | null; details?: string | null; result?: string | null }): string {
  return [clean(c.result), clean(c.details)].filter(Boolean).join(' · ') || clean(c.topic);
}

/** The newest report with something written on it. */
export function newestReport(reports: Array<SellerReport | null | undefined>): SellerReport | null {
  let best: SellerReport | null = null;
  for (const r of reports) {
    if (!r || !r.text) continue;
    if (!best || r.at.getTime() > best.at.getTime()) best = r;
  }
  return best;
}

type VisitRow = {
  visitAt: Date; bookingId: string | null; leadId: string | null; saleId?: string | null; createdById?: string | null;
  result: string | null; note: string | null; feedback: string | null;
};
type DealRow = { id: string; leadId?: string | null; holdNote?: string | null; holdNoteAt?: Date | null; holdNoteById?: string | null };
type Db = {
  dealFollowUp: { findMany: (a: any) => Promise<Array<{ bookingId: string; note: string; byId: string; createdAt: Date }>> };
  customerRecord: { findMany: (a: any) => Promise<Array<{ customerLeadId: string; data: unknown; createdById: string | null; createdAt: Date }>> };
  conversationLog: { findMany: (a: any) => Promise<Array<{ customerLeadId: string | null; topic: string | null; details: string | null; result: string | null; authorId: string; createdAt: Date }>> };
};

/** Rows read per source for one board, newest first. */
const READ_MAX = 5000;

/** A read that cannot take the board down: a rejected query, or a client without that table. */
async function soft<T>(run: () => Promise<T[]>, failed: (why: string) => void): Promise<T[]> {
  try { return await run(); } catch (e) { failed((e as Error).message); return []; }
}

/**
 * The latest report per deal. `visits` are the board's own, already read. A visit, a note or a
 * conversation belongs to the customer, so every deal of that customer has it; a follow-up and a
 * hold note belong to the one deal.
 */
export async function loadSellerReports(
  db: Db, deals: DealRow[], visits: VisitRow[], failed: (why: string) => void = () => undefined,
): Promise<Map<string, SellerReport>> {
  const dealIds = deals.map((d) => d.id);
  const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
  const [followUps, notes, logs] = await Promise.all([
    dealIds.length ? soft(() => db.dealFollowUp.findMany({
      where: { bookingId: { in: dealIds } }, orderBy: { createdAt: 'desc' }, take: READ_MAX,
      select: { bookingId: true, note: true, byId: true, createdAt: true },
    }), failed) : [],
    leadIds.length ? soft(() => db.customerRecord.findMany({
      where: { customerLeadId: { in: leadIds }, kind: { in: ['conversation', 'note'] } }, orderBy: { createdAt: 'desc' }, take: READ_MAX,
      select: { customerLeadId: true, data: true, createdById: true, createdAt: true },
    }), failed) : [],
    leadIds.length ? soft(() => db.conversationLog.findMany({
      where: { customerLeadId: { in: leadIds } }, orderBy: { createdAt: 'desc' }, take: READ_MAX,
      select: { customerLeadId: true, topic: true, details: true, result: true, authorId: true, createdAt: true },
    }), failed) : [],
  ]);

  const byDeal = new Map<string, SellerReport>();
  const byLead = new Map<string, SellerReport>();
  const put = (into: Map<string, SellerReport>, key: string | null | undefined, r: SellerReport) => {
    if (!key) return;
    const best = newestReport([into.get(key), r]);
    if (best) into.set(key, best);
  };
  for (const v of visits) {
    const r: SellerReport = { kind: 'visit', text: visitReportText(v), at: v.visitAt, byId: v.saleId ?? v.createdById ?? null };
    put(byDeal, v.bookingId, r);
    put(byLead, v.leadId, r);
  }
  for (const f of followUps) put(byDeal, f.bookingId, { kind: 'follow_up', text: clean(f.note), at: f.createdAt, byId: f.byId });
  for (const n of notes) put(byLead, n.customerLeadId, { kind: 'note', text: noteText(n.data), at: n.createdAt, byId: n.createdById });
  for (const c of logs) put(byLead, c.customerLeadId, { kind: 'conversation', text: conversationText(c), at: c.createdAt, byId: c.authorId });

  const out = new Map<string, SellerReport>();
  for (const d of deals) {
    const hold = d.holdNoteAt ? { kind: 'hold' as const, text: clean(d.holdNote), at: d.holdNoteAt, byId: d.holdNoteById ?? null } : null;
    const best = newestReport([byDeal.get(d.id), d.leadId ? byLead.get(d.leadId) : null, hold]);
    if (best) out.set(d.id, { ...best, text: shortenReport(best.text) });
  }
  return out;
}

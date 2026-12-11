import type { LeadAssigned, LeadNextStep } from '../common/lead-brief';
import { isClosedLeadStatus } from '../customer-lead/lead-status';
import type { LastContact } from './last-contact';
import { shapeJourney, type JourneyRow } from './lead-journey';
import { responseStats } from './online-sale.rules';

/**
 * The online team, person by person (2026-12-10: "show the team's performance and the quality of their
 * communication"). Every figure is one Online Leads already shows on a row, counted over the leads a
 * person holds that arrived in the chosen days, so a manager can open Online Leads with that seller and
 * those dates and find the same leads:
 *
 *   leads             theirs now, arrived in the days chosen
 *   given             how they got it (lead-brief.ts assignedOf): by the rules, by a person, or other
 *                     (came with the lead from Zoho or respond.io, or not recorded)
 *   answered in 1 h   the dashboard's first-response figures (online-sale.rules.ts responseStats)
 *   contacts          the count each row shows (lead-journey.ts): calls, visits, notes, a day of chat once
 *   written down      the last contact has words to read: its note, its report, or the message sent
 *                     (last-contact.ts); a contact newer than any words is not written down
 *   next plan         the row's next step (lead-brief.ts nextStepOf), ahead or overdue, over the leads
 *                     still open: a closed lead needs no plan
 *   appointments      leads with an appointment made, and leads who came to us: to an appointment, or
 *                     to the office (lead-journey.ts, the row's Appointment)
 *   deals won         deals of those leads in a won stage
 *
 * A source that could not be read leaves its figures null ("could not be read"), never 0.
 */

export interface TeamLead {
  id: string; ownerIds: string[]; status: string | null;
  createdAt: Date; originalCreatedAt: Date | null; responseDueAt: Date | null; firstContactedAt: Date | null;
}

export interface TeamFacts {
  /** Null: not read. */
  briefs: Map<string, { assigned: LeadAssigned; next: LeadNextStep | null }> | null;
  journeys: Map<string, JourneyRow> | null;
  last: Map<string, LastContact> | null;
  won: Map<string, number> | null;
}

export interface TeamFigures {
  leads: number;
  given: { rules: number; byHand: number; other: number } | null;
  response: { onTimePct: number | null; onTime: number; decided: number; medianMinutes: number | null; waitingLate: number };
  contacts: { total: number; perLead: number | null } | null;
  writtenDown: number | null;
  open: number;
  nextPlan: number | null;
  overdue: number | null;
  booked: number | null;
  came: number | null;
  won: number | null;
}

/** The last contact can be read: there are words, and they are not older than the contact itself. */
export function writtenDown(l: LastContact | null | undefined): boolean {
  return !!l?.contact && !!l.words && l.words.at.getTime() >= l.contact.at.getTime();
}

/** How a lead got its seller, in three: the rules, a person, or something else (an import, or not recorded). */
export function givenHow(a: LeadAssigned | null | undefined): 'rules' | 'byHand' | 'other' {
  if (a?.how === 'automatic' && a.rule) return 'rules';
  if (a?.how === 'by_person' || a?.how === 'registration') return 'byHand';
  return 'other';
}

const count = <T>(rows: T[], test: (r: T) => boolean) => rows.reduce((n, r) => n + (test(r) ? 1 : 0), 0);

export function teamFigures(leads: TeamLead[], f: TeamFacts, now: Date): TeamFigures {
  const open = leads.filter((l) => !isClosedLeadStatus(l.status));
  const r = responseStats(leads.filter((l) => l.firstContactedAt || !isClosedLeadStatus(l.status)), now);
  const journeys = f.journeys
    ? leads.map((l) => shapeJourney(f.journeys!.get(l.id), { arrivedAt: l.originalCreatedAt ?? l.createdAt, hasSeller: true }, null, now))
    : null;
  const contacts = journeys ? journeys.reduce((n, j) => n + j.contacts.total, 0) : null;
  const next = (l: TeamLead) => f.briefs!.get(l.id)?.next ?? null;
  return {
    leads: leads.length,
    given: f.briefs ? {
      rules: count(leads, (l) => givenHow(f.briefs!.get(l.id)?.assigned) === 'rules'),
      byHand: count(leads, (l) => givenHow(f.briefs!.get(l.id)?.assigned) === 'byHand'),
      other: count(leads, (l) => givenHow(f.briefs!.get(l.id)?.assigned) === 'other'),
    } : null,
    response: { onTimePct: r.onTimePct, onTime: r.onTime, decided: r.answered + r.waitingLate, medianMinutes: r.medianMinutes, waitingLate: r.waitingLate },
    contacts: contacts === null ? null : { total: contacts, perLead: leads.length ? Math.round((contacts / leads.length) * 10) / 10 : null },
    writtenDown: f.last ? count(leads, (l) => writtenDown(f.last!.get(l.id))) : null,
    open: open.length,
    nextPlan: f.briefs ? count(open, (l) => !!next(l) && !next(l)!.overdue) : null,
    overdue: f.briefs ? count(open, (l) => !!next(l)?.overdue) : null,
    booked: journeys ? count(journeys, (j) => j.appointment.booked > 0) : null,
    came: journeys ? count(journeys, (j) => j.appointment.state === 'came') : null,
    won: f.won ? leads.reduce((n, l) => n + (f.won!.get(l.id) ?? 0), 0) : null,
  };
}

/** One row per person, in the order given, and the team as a whole (a lead two of them hold counts once). */
export function teamTable(
  members: { id: string; name: string; left: boolean }[], leads: TeamLead[], f: TeamFacts, now: Date,
): { members: Array<{ id: string; name: string; left: boolean } & TeamFigures>; total: TeamFigures } {
  return {
    members: members.map((m) => ({ ...m, ...teamFigures(leads.filter((l) => l.ownerIds.includes(m.id)), f, now) })),
    total: teamFigures(leads.filter((l) => members.some((m) => l.ownerIds.includes(m.id))), f, now),
  };
}

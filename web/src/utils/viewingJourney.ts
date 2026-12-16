/**
 * Sales › Pipelines & Journeys (owner, 2026-12-15, #32). The words and colours of the after-viewing
 * journey, kept in step with the server's api/src/viewing-journey/viewing-journey.rules.ts. Pure; tested
 * in api/test/web/viewing-journey-web.spec.ts.
 */
import { businessToday } from './today';

export type StepState = 'upcoming' | 'due_today' | 'overdue' | 'done' | 'missed' | 'cancelled';

export interface JourneyStep {
  id: string; seq: number; kind: string; label: string;
  date: string; time: string; dueAt: string; state: StepState;
  outcome: string | null; outcomeLabel: string; note: string | null;
  doneDate: string | null; taskId: string | null; mayWrite: boolean;
}

export interface Journey {
  id: string; leadId: string; customerName: string; visitId: string;
  viewedAt: string; viewedDate: string; viewedTime: string;
  dealId: string | null; agencyId: string | null; agencyName: string | null;
  sellerId: string | null; sellerName: string | null;
  status: 'open' | 'ended'; outcome: string | null; outcomeLabel: string; note: string | null; endedDate: string | null;
  overdue: number; dueToday: number; steps: JourneyStep[];
}

export interface JourneyList {
  journeys: Journey[]; truncated: boolean; cap: number; switchOn: boolean;
  outcomes: { step: Record<string, string>; end: Record<string, string> };
}

export interface SellerRow {
  sellerId: string | null; name: string;
  customers: number; open: number; holding: number; reservation: number; closedDeals: number;
  viewings: number; openJourneys: number; stepsDue: number; doneOnTime: number; doneLate: number; missed: number; overdueNow: number;
}

export interface SellerReport { from: string; to: string; rows: SellerRow[]; totals: Record<string, number>; dealsTruncated: boolean }

export interface AgencyRow {
  agencyId: string | null; agencyName: string;
  customers: number; active: number; viewed: number; inJourney: number; inPipeline: number; sold: number;
}

export interface AgencyReport { rows: AgencyRow[]; totals: Record<string, number>; truncated: boolean; cap: number }

type ChipColor = 'default' | 'primary' | 'success' | 'warning' | 'error' | 'info';

export const STEP_STATE: Record<StepState, { label: string; color: ChipColor; filled: boolean }> = {
  upcoming: { label: 'Upcoming', color: 'default', filled: false },
  due_today: { label: 'Due today', color: 'warning', filled: true },
  overdue: { label: 'Overdue', color: 'error', filled: true },
  done: { label: 'Done', color: 'success', filled: false },
  missed: { label: 'Missed', color: 'default', filled: true },
  cancelled: { label: 'Not needed', color: 'default', filled: false },
};

/** "1 day · 16 Dec, 14:00 · Overdue" - what a step's chip says when pointed at. */
export function stepTitle(s: Pick<JourneyStep, 'label' | 'date' | 'time' | 'state' | 'outcomeLabel' | 'note'>, fmt: (ymd: string) => string): string {
  const parts = [s.label, `${fmt(s.date)}, ${s.time}`, STEP_STATE[s.state].label];
  if (s.outcomeLabel) parts.push(s.outcomeLabel);
  if (s.note) parts.push(s.note);
  return parts.join(' · ');
}

/** The step a seller should write up next: overdue first, then due today, then the nearest still open. */
export function nextStep(j: Pick<Journey, 'steps' | 'status'>): JourneyStep | null {
  if (j.status !== 'open') return null;
  const open = j.steps.filter((s) => s.mayWrite);
  return open.find((s) => s.state === 'overdue') ?? open.find((s) => s.state === 'due_today') ?? open[0] ?? null;
}

/** The query of the journeys list. Only what was chosen; `open` is the server's default. */
export function journeyQuery(f: { status: string; seller: string; attention: boolean }): Record<string, string> {
  const q: Record<string, string> = {};
  if (f.status && f.status !== 'open') q.status = f.status;
  if (f.seller) q.seller = f.seller;
  if (f.attention) q.attention = '1';
  return q;
}

/** This Bangkok month so far, as the per-seller report's default range. */
export function monthSoFar(now: Date = new Date()): { from: string; to: string } {
  const today = businessToday(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

/** Done on time out of the steps that were due, as a whole percentage; '—' with none due. */
export function onTimeRate(r: Pick<SellerRow, 'stepsDue' | 'doneOnTime'>): string {
  return r.stepsDue ? `${Math.round((r.doneOnTime / r.stepsDue) * 100)}%` : '—';
}

/** The agency's own page, on its customers. */
export const agencyCustomersLink = (agencyId: string) => `/agencies/${encodeURIComponent(agencyId)}?tab=${encodeURIComponent('Customers Brought')}`;

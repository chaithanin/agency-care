/**
 * Agencies → New Acquisition: the new-agency pipeline (owner, 2026-12-26) — pure rules.
 *
 * The owner, on the tab that held only the agency-recruiting workflow: "all new agency whom we
 * onboarding need to show here, new agencies that we added in the last 2 months need to show here
 * at the first pipeline so our seller can use the pipeline and it will be connected to the
 * onboarding agency list. So we can tracking them. The pipeline design interface need to look same
 * as leads but as agency."
 *
 * ── What the board is ───────────────────────────────────────────────────────
 *
 * The Onboarding page's own records, laid out in columns the way the Leads board lays out deals:
 *
 *     Not started        agencies added in the window that have no onboarding yet
 *     Phase 1 … 7        every onboarding still open, in the phase its checklist puts it in
 *     Completed          finished onboardings of agencies added in the window
 *
 * So an onboarding still open is always on the board, however long ago its agency was added: a
 * seller tracking it must not lose it because the agency is three months old. An agency added in
 * the window is on the board whatever happened to it. The only cards that leave are the finished
 * onboardings of agencies added before the window.
 *
 * "Added" is `agencies.created_at`: the day the agency came into this system. That is the day the
 * owner's rule of 2026-11-17 starts an onboarding on ("All new agency that we uploading to our new
 * system must to come automaticaly to this page"), uploads included.
 *
 * ── Why the cards cannot be dragged ─────────────────────────────────────────
 *
 * On the Leads board a deal's stage is a field, so a drop sets it. An onboarding's phase is not
 * stored anywhere: it is the first phase with a required item left (`currentPhase`). Dropping a
 * card on Phase 4 would have to tick every required item of phases 1 to 3, on nobody's word. The
 * card moves when its checklist is ticked, in the onboarding it opens.
 *
 * No Prisma here. The service reads the rows and asks these functions where they go.
 */
import { bangkokToday } from '../common/day-range';

/** The owner's window: agencies added in the last two months. */
export const PIPELINE_MONTHS = 2;

/** The most agencies with no onboarding read at once. Past it the board says it stopped. */
export const NOT_STARTED_CAP = 500;

export const NOT_STARTED = 'not_started';
export const COMPLETED = 'completed';
export const phaseKey = (no: number) => `phase_${no}`;

export interface PipelineColumnDef {
  key: string;
  label: string;
  /** Header colour. White text sits on it, so every one is dark enough for that (4.5:1 or more). */
  color: string;
  /** The phase number of a phase column. */
  phase?: number;
}

/** One colour per column, light to deep: where a card is reads from across the room. */
const PHASE_COLORS: Record<number, string> = {
  1: '#0369A1',
  2: '#2563EB',
  3: '#4F46E5',
  4: '#7C3AED',
  5: '#B45309',
  6: '#0F766E',
  7: '#047857',
};

/** The board's columns, in order, from the onboarding phases (`ONBOARDING_PHASES`). */
export function pipelineColumns(phases: readonly { no: number; name: string }[]): PipelineColumnDef[] {
  return [
    { key: NOT_STARTED, label: 'Not started', color: '#64748B' },
    ...[...phases].sort((a, b) => a.no - b.no).map((p) => ({
      key: phaseKey(p.no), label: `${p.no}. ${p.name}`, color: PHASE_COLORS[p.no] ?? '#475569', phase: p.no,
    })),
    { key: COMPLETED, label: 'Completed', color: '#166534' },
  ];
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `yyyy-mm-dd` that is a real day, else null. */
export function validDay(value?: string | null): string | null {
  const m = DAY.exec(String(value ?? '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? m[0] : null;
}

/**
 * The window's first day: the same day `months` back, or that month's last day when it has no such
 * day (31 December → 31 October, 30 April → 28 or 29 February).
 */
export function windowStart(today: string, months: number = PIPELINE_MONTHS): string {
  const day = validDay(today);
  if (!day) throw new Error(`Not a day: ${today}`);
  const [y, m, d] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * What `GET /agency-onboarding/pipeline` is asked. New Acquisition sends `since`, `q` and `sellerId`.
 * The Onboarding page (owner, 2026-12-31) sends `mode: 'onboarding'` with its own filters: Status,
 * Phase, and Active from/to (the last activity), the same ones its cards are read with.
 */
export interface PipelineOpts {
  since?: string;
  q?: string;
  sellerId?: string;
  mode?: string;
  status?: string;
  phase?: string;
  from?: string;
  to?: string;
}

/** The Onboarding page's own filters that are set, trimmed; none = `{}`. */
export function pageFiltersOf(opts: Pick<PipelineOpts, 'status' | 'phase' | 'from' | 'to'>): { status?: string; phase?: string; from?: string; to?: string } {
  const out: { status?: string; phase?: string; from?: string; to?: string } = {};
  for (const k of ['status', 'phase', 'from', 'to'] as const) {
    const v = opts[k]?.trim();
    if (v) out[k] = v;
  }
  return out;
}

/** The Bangkok day a moment falls on, `yyyy-mm-dd`. */
export function bangkokDayOf(at: Date | string | null | undefined): string | null {
  if (!at) return null;
  const t = new Date(at);
  return Number.isNaN(t.getTime()) ? null : bangkokToday(t);
}

/** What the board needs of an onboarding (a row of `AgencyOnboardingService.list`). */
export interface PipelineOnboarding {
  agencyId: string;
  agencyName: string;
  status: string;
  phase: number;
  /** When the agency was added, `agencies.created_at`. */
  addedAt: Date | string | null;
  lastActivityAt?: Date | string | null;
}

/** An agency with no onboarding. */
export interface PipelineNotStarted {
  agencyId: string;
  agencyName: string;
  addedAt: Date | string | null;
}

/** The column an onboarding goes in. */
export function columnOf(o: Pick<PipelineOnboarding, 'status' | 'phase'>): string {
  if (o.status === 'completed') return COMPLETED;
  const phase = Math.min(7, Math.max(1, Math.trunc(Number(o.phase) || 1)));
  return phaseKey(phase);
}

/** Is it on the board: still open, or its agency added on or after `since`. */
export function onBoard(o: Pick<PipelineOnboarding, 'status' | 'addedAt'>, since: string): boolean {
  if (o.status !== 'completed') return true;
  const day = bangkokDayOf(o.addedAt);
  return !!day && day >= since;
}

/** Did a seller's or a manager's attention fall on it: these two statuses are the "act now" ones. */
export const needsAttention = (status: string) => status === 'need_attention' || status === 'waiting_agency';

export type PipelineCard<O, N> = ({ kind: 'onboarding' } & O) | ({ kind: 'not_started' } & N);

export interface PipelineColumn<O, N> extends PipelineColumnDef {
  count: number;
  /** Cards here waiting on somebody: need attention or waiting for the agency. */
  attention: number;
  /** Cards here whose agency was added in the window. */
  added: number;
  cards: PipelineCard<O, N>[];
}

const time = (at: Date | string | null | undefined) => (at ? new Date(at).getTime() || 0 : 0);

/**
 * The board. Within a column: the ones waiting on somebody first, then the newest agency first,
 * then by name, so the order never shuffles between two loads.
 *
 * `everyOnboarding`: the Onboarding page's own board (owner, 2026-12-31: "option to see as … pipeline
 * view"). There the page's filters decide which onboardings are shown, as they do for its cards, so a
 * finished onboarding of an agency added before the window stays on it. New Acquisition leaves it off.
 */
export function buildPipeline<O extends PipelineOnboarding, N extends PipelineNotStarted>(
  phases: readonly { no: number; name: string }[],
  onboardings: readonly O[],
  notStarted: readonly N[],
  since: string,
  opts: { everyOnboarding?: boolean } = {},
): PipelineColumn<O, N>[] {
  const columns = pipelineColumns(phases).map((c): PipelineColumn<O, N> => ({ ...c, count: 0, attention: 0, added: 0, cards: [] }));
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const inWindow = (at: Date | string | null | undefined) => { const d = bangkokDayOf(at); return !!d && d >= since; };

  for (const o of onboardings) {
    if (!opts.everyOnboarding && !onBoard(o, since)) continue;
    const col = byKey.get(columnOf(o));
    if (!col) continue;
    col.cards.push({ kind: 'onboarding', ...o });
    if (needsAttention(o.status)) col.attention++;
    if (inWindow(o.addedAt)) col.added++;
  }
  const first = byKey.get(NOT_STARTED)!;
  for (const n of notStarted) {
    if (!inWindow(n.addedAt)) continue;
    first.cards.push({ kind: 'not_started', ...n });
    first.added++;
  }

  const waits = (c: PipelineCard<O, N>) => (c.kind === 'onboarding' && needsAttention(c.status) ? 0 : 1);
  for (const col of columns) {
    col.cards.sort((a, b) => waits(a) - waits(b) || time(b.addedAt) - time(a.addedAt) || a.agencyName.localeCompare(b.agencyName));
    col.count = col.cards.length;
  }
  return columns;
}

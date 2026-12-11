/**
 * The agency score and grade (owner, 2026-12-10, Agencies → Scores: SALES, GROWTH and RISK were
 * "—" and nearly every agency was a C).
 *
 * "AI Calculate" counted visit plans and nothing else: ten points a plan, every status, so a plan
 * nobody went to scored like a visit, and an agency that sold ten units with us and was visited
 * once was graded below one that was planned eight times and sold nothing. It is replaced by this
 * rule - no AI call, plain arithmetic a manager can check by hand from the figures beside it.
 *
 * The figures are the Master Agency figures (agency-master.rules), counted over the chosen period:
 * a number on the Scores page is the number on the agency's page and the All Agencies list for the
 * same period. Nothing here reads the database.
 *
 *   Visits we made        20  full at 2 visits a month
 *   Calls / texts         10  full at 4 a month
 *   Customers brought     20  full at 2 a month
 *   Units sold            30  full at 1 unit a month
 *   Growth                10  this period's activity against the period before, same length
 *   Low risk              10  lost to no contact for 30+ days, a falling trend, or stopping selling
 *                        ---
 *                        100   A 75+  ·  B 50+  ·  C 25+  ·  D below 25
 *
 * Each activity earns its share of its weight in proportion to the target, capped at the weight:
 * one visit in a month is 10 of the 20. The targets are per month and scale with the period
 * (`scoringMonths`): a calendar month is 1, a year 12, so a year asks for 24 visits - whole numbers a
 * manager can check - and a week for at least one.
 *
 * Growth cannot be measured without an earlier period (All years): it is then left out and the
 * other parts are scaled to 100, never filled with a guess.
 */
import type { Prisma } from '@prisma/client';
import { OFF_PLAN_STATUSES, workedWhere } from '../common/activity-progress';
import { dateOnlyIn, periodDays, wholeMonths, type MasterPeriod } from '../agency/master-period.rules';

export const SCORE_WEIGHTS = { visits: 20, calls: 10, customers: 20, units: 30, growth: 10, risk: 10 } as const;
export type ScorePart = keyof typeof SCORE_WEIGHTS;

/** What earns an activity's full weight, per month. */
export const MONTHLY_TARGETS = { visits: 2, calls: 4, customers: 2, units: 1 } as const;
export type ActivityPart = keyof typeof MONTHLY_TARGETS;

export type Grade = 'A' | 'B' | 'C' | 'D';
export const GRADE_BANDS: readonly { grade: Grade; min: number }[] = [
  { grade: 'A', min: 75 }, { grade: 'B', min: 50 }, { grade: 'C', min: 25 }, { grade: 'D', min: 0 },
];

/** What makes an agency a risk, and what each reason costs on a 0-100 risk level. */
export const RISK_RULES = {
  /** No contact for this many days or more. */
  quietDays: 30,
  quietPoints: 50,
  longQuietDays: 60,
  longQuietPoints: 65,
  veryLongQuietDays: 90,
  veryLongQuietPoints: 80,
  /** Nothing recorded with the agency at all. */
  neverPoints: 80,
  /** Activity down by this share or more against the period before. */
  fallingDrop: 0.3,
  fallingPoints: 30,
  /** Sold with us before, nothing sold in this period. */
  stoppedSellingPoints: 20,
  /** Risk level from which it reads Medium / High. */
  medium: 30,
  high: 60,
} as const;

/** The average month, for scaling the monthly targets to a range that is not whole months. */
export const DAYS_PER_MONTH = 365.25 / 12;

/**
 * How many months a period counts as, for the targets (2026-12-11).
 *
 *   years                    12 a year: "2026" is 12, "2024, 2026" is 24
 *   whole calendar months    as many: November is 1, a quarter 3
 *   any other From–To range  its days over the average month (10–16 Nov is 0.23)
 *   all years                the calendar months from the first record's month to today's, both in
 *
 * A month counts as one whatever its days, so a target is a whole number a manager can check by
 * hand: 2 visits for November and for February alike, not 1.97 and 1.84.
 */
export function scoringMonths(period: MasterPeriod | null, firstDay: string | null, asOf: string): number {
  if (!period) {
    if (!firstDay) return 1;
    const [fy, fm] = firstDay.split('-').map(Number);
    const [ty, tm] = asOf.split('-').map(Number);
    return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
  }
  if (period.kind === 'years') {
    return period.windows.reduce((n, w) => n + (Number(w.to.slice(0, 4)) - Number((w.from ?? w.to).slice(0, 4)) + 1) * 12, 0);
  }
  const whole = period.windows.reduce((n, w) => n + (w.from ? wholeMonths(w.from, w.to) : 0), 0);
  if (whole && period.windows.every((w) => w.from && wholeMonths(w.from, w.to))) return whole;
  return (periodDays(period) ?? DAYS_PER_MONTH) / DAYS_PER_MONTH;
}

/** The four activities of one period. */
export interface PeriodActivity {
  visits: number;
  calls: number;
  customers: number;
  units: number;
}

/** Growth and the falling trend compare one number per period: the four activities added up. */
export const activityTotal = (a: PeriodActivity): number => a.visits + a.calls + a.customers + a.units;

export interface ScoreInput {
  current: PeriodActivity;
  /** The period before, of the same length; null when there is none (All years). */
  previous: PeriodActivity | null;
  /** Months the period counts as (`scoringMonths`) - what the monthly targets are multiplied by. */
  periodMonths: number;
  /** Days from the last contact of any kind to the period's last day (or today); null = never. */
  daysSinceContact: number | null;
  /** Any unit sold with us up to the period's last day. */
  soldBefore: boolean;
}

export type GrowthStatus = 'new' | 'up' | 'steady' | 'down' | 'none' | 'not_measured';

export interface Growth {
  previous: number | null;
  current: number;
  /** (current - previous) / previous; null when it cannot be worked out. */
  change: number | null;
  status: GrowthStatus;
  points: number | null;
}

export type RiskKey = 'never_contacted' | 'no_contact' | 'falling' | 'stopped_selling';
export interface RiskReason {
  key: RiskKey;
  points: number;
  text: string;
}

export interface Risk {
  level: number;
  label: 'Low' | 'Medium' | 'High';
  reasons: RiskReason[];
}

export interface AgencyScore {
  /** Points earned per part, out of SCORE_WEIGHTS; growth is null when it was not measured. */
  parts: Record<ScorePart, number | null>;
  total: number;
  grade: Grade;
  growth: Growth;
  risk: Risk;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** The count that earns an activity's full weight over a period of `months` - never less than one. */
export function targetFor(part: ActivityPart, months: number): number {
  return Math.max(1, MONTHLY_TARGETS[part] * Math.max(0, months));
}

/** An activity's points: its share of the target, capped at the weight. */
export function activityPoints(part: ActivityPart, count: number, months: number): number {
  return round1(SCORE_WEIGHTS[part] * clamp01(Math.max(0, count) / targetFor(part, months)));
}

/**
 * Growth: this period's activity against the period before.
 *
 *   no period before          not measured (left out of the score)
 *   nothing in either         none - 0 points
 *   nothing before, some now  new - full points
 *   otherwise                 half the points when steady, all of them at +50%, none at -50%
 */
export function growthOf(current: PeriodActivity, previous: PeriodActivity | null): Growth {
  const cur = activityTotal(current);
  const weight = SCORE_WEIGHTS.growth;
  if (!previous) return { previous: null, current: cur, change: null, status: 'not_measured', points: null };
  const prev = activityTotal(previous);
  if (prev === 0) {
    return cur === 0
      ? { previous: 0, current: 0, change: null, status: 'none', points: 0 }
      : { previous: 0, current: cur, change: null, status: 'new', points: weight };
  }
  const change = (cur - prev) / prev;
  const status: GrowthStatus = change >= 0.1 ? 'up' : change <= -0.1 ? 'down' : 'steady';
  return { previous: prev, current: cur, change: round1(change * 100) / 100, status, points: round1(weight * clamp01(0.5 + change)) };
}

/** The risk level (0-100, higher is riskier) and every reason that raised it. */
export function riskOf(input: Pick<ScoreInput, 'current' | 'daysSinceContact' | 'soldBefore'>, growth: Growth): Risk {
  const r = RISK_RULES;
  const reasons: RiskReason[] = [];
  const d = input.daysSinceContact;
  if (d === null) {
    reasons.push({ key: 'never_contacted', points: r.neverPoints, text: 'No contact recorded' });
  } else if (d >= r.quietDays) {
    const points = d >= r.veryLongQuietDays ? r.veryLongQuietPoints : d >= r.longQuietDays ? r.longQuietPoints : r.quietPoints;
    reasons.push({ key: 'no_contact', points, text: `No contact for ${d} days` });
  }
  if (growth.change !== null && growth.change <= -r.fallingDrop) {
    reasons.push({
      key: 'falling', points: r.fallingPoints,
      text: `Activity fell ${Math.round(-growth.change * 100)}% (${growth.previous} → ${growth.current})`,
    });
  }
  if (input.soldBefore && input.current.units === 0) {
    reasons.push({ key: 'stopped_selling', points: r.stoppedSellingPoints, text: 'Sold with us before, no unit sold in this period' });
  }
  const level = Math.min(100, reasons.reduce((n, x) => n + x.points, 0));
  return { level, label: level >= r.high ? 'High' : level >= r.medium ? 'Medium' : 'Low', reasons };
}

export function gradeOf(total: number): Grade {
  return (GRADE_BANDS.find((b) => total >= b.min) ?? GRADE_BANDS[GRADE_BANDS.length - 1]).grade;
}

/** The whole score of one agency for one period. */
export function scoreAgency(input: ScoreInput): AgencyScore {
  const months = input.periodMonths;
  const growth = growthOf(input.current, input.previous);
  const risk = riskOf(input, growth);
  const parts: Record<ScorePart, number | null> = {
    visits: activityPoints('visits', input.current.visits, months),
    calls: activityPoints('calls', input.current.calls, months),
    customers: activityPoints('customers', input.current.customers, months),
    units: activityPoints('units', input.current.units, months),
    growth: growth.points,
    risk: round1(SCORE_WEIGHTS.risk * (1 - risk.level / 100)),
  };
  const earned = Object.values(parts).reduce<number>((n, p) => n + (p ?? 0), 0);
  // Growth not measured: the other parts are scaled to 100 rather than the gap filled with a guess.
  const outOf = parts.growth === null ? 100 - SCORE_WEIGHTS.growth : 100;
  const total = Math.round((earned * 100) / outOf);
  return { parts, total, grade: gradeOf(total), growth, risk };
}

/**
 * "How the score is worked out", for the page - built from the constants above, so the page can
 * never describe a different rule from the one that scored the agencies.
 */
export function scoreExplained() {
  const t = MONTHLY_TARGETS;
  const r = RISK_RULES;
  const w = SCORE_WEIGHTS;
  return {
    weights: w,
    targets: t,
    grades: GRADE_BANDS,
    risk: r,
    lines: [
      `Visits we made: up to ${w.visits} points - full at ${t.visits} visits a month; fewer earn their share.`,
      `Calls and texts: up to ${w.calls} points - full at ${t.calls} a month.`,
      `Customers brought: up to ${w.customers} points - full at ${t.customers} a month.`,
      `Units sold: up to ${w.units} points - full at ${t.units} unit a month.`,
      `Growth: up to ${w.growth} points - this period's visits + calls + customers + units against the period before, of the same length. `
        + `Steady earns half, +50% or more earns all, -50% or worse earns none; new activity earns all. With All years there is no period before: growth is left out and the rest is scaled to 100.`,
      `Low risk: up to ${w.risk} points, lost as the risk level rises (0-100). No contact for ${r.quietDays}+ days adds ${r.quietPoints} `
        + `(${r.longQuietDays}+ days ${r.longQuietPoints}, ${r.veryLongQuietDays}+ days or never ${r.veryLongQuietPoints}); activity down ${Math.round(r.fallingDrop * 100)}% or more adds ${r.fallingPoints}; `
        + `sold before but nothing this period adds ${r.stoppedSellingPoints}.`,
      `Targets scale with the period: a calendar month counts as 1 month and a year as 12, so a year asks for 12 times a month's; `
        + `any other From–To range counts its days (${Math.round(DAYS_PER_MONTH * 100) / 100} a month); All years counts the months since the first record. A target is never less than 1.`,
      `Grade: ${GRADE_BANDS.filter((b) => b.min > 0).map((b) => `${b.grade} ${b.min}+`).join(', ')}, D below ${GRADE_BANDS[GRADE_BANDS.length - 2].min}.`,
    ],
  };
}

// ── Activity tags ─────────────────────────────────────────────────────────────

/**
 * What an agency did with us in the period, as tags to filter by (owner, 2026-12-10: "activity
 * tags (call, brought a customer, sold, message, plan) that come from the sellers' records").
 *
 * Each tag is read from a figure the page shows, so a tag never says something its number does not:
 *   visit             a visit we made
 *   call              a Call activity, or a phone call from the call log
 *   message           a Call / Text activity recorded as a text
 *   plan              a plan in the period that is not done yet (not cancelled or moved)
 *   brought_customer  a customer registered to the agency
 *   sold              a unit sold
 *   visited_us        an office visit or an attended appointment
 */
export const ACTIVITY_TAGS = ['visit', 'call', 'message', 'plan', 'brought_customer', 'sold', 'visited_us'] as const;
export type ActivityTag = (typeof ACTIVITY_TAGS)[number];

export const ACTIVITY_TAG_LABELS: Record<ActivityTag, string> = {
  visit: 'Visit', call: 'Call', message: 'Message', plan: 'Plan',
  brought_customer: 'Brought a customer', sold: 'Sold', visited_us: 'Visited us',
};

/**
 * A plan in the period that has not been done yet: not cancelled, moved or postponed, and not worked
 * (common/activity-progress `workedWhere` - done, reported, checked in or the call recorded). The
 * "Plan" tag. Built from the worked rule itself, so a plan is either worked or open, never both.
 */
export function openPlanWhere(period: MasterPeriod | null): Prisma.VisitPlanWhereInput {
  return { AND: [{ status: { notIn: OFF_PLAN_STATUSES as never } }, { NOT: workedWhere() }, dateOnlyIn('planDate', period)] };
}

export function activityTagsOf(
  f: { visitsWeMade: number; callTextActivities: number; phoneCalls: number; customersBrought: number; unitsSold: number; theyVisitedUs: number },
  texts: number,
  openPlans: number,
): ActivityTag[] {
  const on: Record<ActivityTag, boolean> = {
    visit: f.visitsWeMade > 0,
    call: f.phoneCalls > 0 || f.callTextActivities - texts > 0,
    message: texts > 0,
    plan: openPlans > 0,
    brought_customer: f.customersBrought > 0,
    sold: f.unitsSold > 0,
    visited_us: f.theyVisitedUs > 0,
  };
  return ACTIVITY_TAGS.filter((t) => on[t]);
}

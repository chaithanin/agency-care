/**
 * Marketing Center — budgets, ad drafts and their approval chain (2026-11-27, Meta Ads Management
 * Center phase 3). Pure functions; the services read and write, these decide.
 *
 * Owner decisions (27 Nov 2026):
 *  - step 1 is approved by a manager (manager or super_admin), never by the person who created it;
 *  - step 2 is approved by a super_admin, never by the creator and never by the step-1 approver;
 *  - EVERY ad draft and every budget needs both steps (no amount below which step 2 is skipped).
 *
 * Nothing in phase 3 calls Meta. A draft that is Approved waits for phase 4 to publish it, and when
 * it is published every ad is created PAUSED.
 */
import { can, type RoleHolder } from '../common/role-access';

// ── who decides ────────────────────────────────────────────────────────────────────────────────

export const STEP_ROLES: Record<1 | 2, readonly string[]> = {
  1: ['manager', 'super_admin'],
  2: ['super_admin'],
};
export const STEPS = [1, 2] as const;
export type Step = (typeof STEPS)[number];

/** Who may create and edit budgets and drafts (owner, 26 Nov: marketing staff and managers). */
export const PLANNER_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;

export interface Decision { step: number; decision: string; deciderId: string; version: number }

/** The decisions that count: those for the CURRENT version only. Editing starts the chain again. */
export function currentDecisions(all: Decision[], version: number): Decision[] {
  return all.filter((d) => d.version === version);
}

/** The step waiting for a decision, or null when both are approved (or one was rejected). */
export function nextStep(decisions: Decision[]): Step | null {
  if (decisions.some((d) => d.decision === 'rejected')) return null;
  const done = new Set(decisions.filter((d) => d.decision === 'approved').map((d) => d.step));
  for (const s of STEPS) if (!done.has(s)) return s;
  return null;
}

/**
 * May this person decide this step? A reason when not — shown to them as it is. The creator never
 * approves their own work, and step 2 is a second pair of eyes: not the person who did step 1.
 */
export function whyNotDecider(
  user: (RoleHolder & { id: string }) | null | undefined,
  step: Step,
  createdById: string,
  decisions: Decision[],
): string | null {
  if (!user) return 'Sign in first';
  if (!can(user, STEP_ROLES[step])) return step === 1 ? 'Step 1 is approved by a manager' : 'Step 2 is approved by a super admin';
  if (user.id === createdById) return 'You created this, so someone else approves it';
  if (step === 2 && decisions.some((d) => d.step === 1 && d.deciderId === user.id && d.decision === 'approved')) {
    return 'You approved step 1, so someone else approves step 2';
  }
  return null;
}

// ── states ─────────────────────────────────────────────────────────────────────────────────────

/**
 * draft → pending (submitted) → approved (both steps) → published (phase 4)
 *            ↘ rejected (either step)  → draft again when edited
 * Any edit of a pending or approved item takes it back to draft with a new version, so an approval
 * is always of exactly what will be used.
 */
export const DRAFT_STATES = ['draft', 'pending', 'approved', 'rejected', 'published', 'archived'] as const;
export type PlanState = (typeof DRAFT_STATES)[number];

export const EDITABLE: readonly PlanState[] = ['draft', 'pending', 'approved', 'rejected'];

/** What an edit does to the state and version. Published and archived items are not edited here. */
export function afterEdit(state: PlanState, version: number): { state: PlanState; version: number } | null {
  if (!EDITABLE.includes(state)) return null;
  // a draft that was never submitted keeps its version; anything that had been looked at starts again
  return state === 'draft' ? { state, version } : { state: 'draft', version: version + 1 };
}

/** The state after a decision on the waiting step. */
export function afterDecision(step: Step, decision: 'approved' | 'rejected'): PlanState {
  if (decision === 'rejected') return 'rejected';
  return step === 2 ? 'approved' : 'pending';
}

// ── money ──────────────────────────────────────────────────────────────────────────────────────

/** Baht as typed → satang as an integer. Refuses anything that is not a positive amount. */
export function toSatang(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '').trim()) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 1e12) return null;
  return Math.round(n * 100);
}
export const toBaht = (satang: number | bigint | null | undefined) => (satang == null ? null : Number(satang) / 100);

/** A budget period: a month `YYYY-MM` or a year `YYYY`. */
export function periodOf(v: unknown): { period: string; from: string; to: string } | null {
  const s = typeof v === 'string' ? v.trim() : '';
  let m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
  if (m) {
    const y = Number(m[1]); const mo = Number(m[2]);
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return { period: s, from: `${s}-01`, to: `${s}-${String(last).padStart(2, '0')}` };
  }
  m = /^(\d{4})$/.exec(s);
  if (m && Number(m[1]) >= 2020 && Number(m[1]) <= 2100) return { period: s, from: `${s}-01-01`, to: `${s}-12-31` };
  return null;
}

export const SCOPES = ['all', 'account', 'campaign'] as const;
export type Scope = (typeof SCOPES)[number];

/** 50 / 80 / 100 % of the approved amount — the highest line spend has reached, or 0. */
export const ALERT_LINES = [50, 80, 100] as const;
export function alertLevel(spentSatang: number, approvedSatang: number | null | undefined): 0 | 50 | 80 | 100 {
  if (!approvedSatang || approvedSatang <= 0) return 0;
  const pct = (spentSatang / approvedSatang) * 100;
  for (const line of [...ALERT_LINES].reverse()) if (pct >= line) return line;
  return 0;
}

/** Days in the month of `day` (YYYY-MM-DD) from `day` to its last day, both included. */
export function daysLeftInMonth(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;
}

// ── drafts ─────────────────────────────────────────────────────────────────────────────────────

export const OBJECTIVES = ['OUTCOME_LEADS', 'OUTCOME_TRAFFIC', 'OUTCOME_AWARENESS', 'OUTCOME_ENGAGEMENT'] as const;
export const CTAS = ['LEARN_MORE', 'SIGN_UP', 'CONTACT_US', 'GET_QUOTE', 'BOOK_TRAVEL', 'APPLY_NOW', 'SEND_MESSAGE'] as const;
export const SPECIAL_CATEGORIES = ['HOUSING'] as const;

export interface DraftAd {
  name: string;
  pageId: string;
  instagramId?: string | null;
  message: string;           // the primary text
  headline?: string | null;
  description?: string | null;
  cta: string;
  link?: string | null;      // traffic: where the ad goes
  leadFormId?: string | null; // leads: the instant form
  image?: { attachmentId?: string | null; url?: string | null; name?: string | null } | null;
  creativeAssetId?: string | null; // phase 5: the library item it came from
}

export interface DraftSpec {
  campaign: { name: string; objective: string; specialAdCategories: string[] };
  adset: {
    name: string;
    dailyBudgetSatang?: number | null;
    lifetimeBudgetSatang?: number | null;
    startTime?: string | null;
    endTime?: string | null;
    countries: string[];
    ageMin: number;
    ageMax: number;
    genders: number[]; // [] = all, 1 = men, 2 = women (Meta's numbers)
  };
  ads: DraftAd[];
}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const optStr = (v: unknown, max = 500) => str(v, max) || null;

/** Whatever the page sent → a spec in our shape. Unknown keys are dropped. */
export function cleanSpec(raw: unknown): DraftSpec {
  const r = (raw ?? {}) as Record<string, any>;
  const c = (r.campaign ?? {}) as Record<string, unknown>;
  const a = (r.adset ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
  const satang = (v: unknown) => { const n = num(v); return n != null && Number.isFinite(n) && n > 0 ? Math.round(n) : null; };
  const ages = (v: unknown, d: number) => { const n = Number(v); return Number.isInteger(n) ? Math.min(65, Math.max(18, n)) : d; };
  return {
    campaign: {
      name: str(c.name, 200),
      objective: (OBJECTIVES as readonly string[]).includes(String(c.objective)) ? String(c.objective) : 'OUTCOME_LEADS',
      specialAdCategories: Array.isArray(c.specialAdCategories)
        ? c.specialAdCategories.filter((x) => (SPECIAL_CATEGORIES as readonly string[]).includes(String(x))).map(String)
        : [],
    },
    adset: {
      name: str(a.name, 200),
      dailyBudgetSatang: satang(a.dailyBudgetSatang),
      lifetimeBudgetSatang: satang(a.lifetimeBudgetSatang),
      startTime: optStr(a.startTime, 40),
      endTime: optStr(a.endTime, 40),
      countries: Array.isArray(a.countries) ? [...new Set(a.countries.map((x) => String(x).toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)))] : ['TH'],
      ageMin: ages(a.ageMin, 18),
      ageMax: ages(a.ageMax, 65),
      genders: Array.isArray(a.genders) ? [...new Set(a.genders.map(Number).filter((g) => g === 1 || g === 2))] : [],
    },
    ads: (Array.isArray(r.ads) ? r.ads : []).slice(0, 20).map((x: Record<string, any>) => ({
      name: str(x?.name, 200),
      pageId: str(x?.pageId, 40),
      instagramId: optStr(x?.instagramId, 40),
      message: str(x?.message, 5000),
      headline: optStr(x?.headline, 255),
      description: optStr(x?.description, 255),
      cta: (CTAS as readonly string[]).includes(String(x?.cta)) ? String(x?.cta) : 'LEARN_MORE',
      link: optStr(x?.link, 1000),
      leadFormId: optStr(x?.leadFormId, 40),
      image: x?.image && typeof x.image === 'object'
        ? { attachmentId: optStr(x.image.attachmentId, 60), url: optStr(x.image.url, 1000), name: optStr(x.image.name, 200) }
        : null,
      creativeAssetId: optStr(x?.creativeAssetId, 60),
    })),
  };
}

/**
 * What still stops this draft from being submitted — every problem, in words, so the page can show
 * them all at once. An empty list means it can go for approval.
 */
export function draftProblems(spec: DraftSpec, now = Date.now()): string[] {
  const p: string[] = [];
  if (!spec.campaign.name) p.push('The campaign needs a name');
  if (!spec.adset.name) p.push('The ad set needs a name');
  const daily = spec.adset.dailyBudgetSatang ?? null;
  const life = spec.adset.lifetimeBudgetSatang ?? null;
  if (!daily && !life) p.push('Set a daily or a lifetime budget');
  if (daily && life) p.push('Choose a daily OR a lifetime budget, not both');
  const start = spec.adset.startTime ? Date.parse(spec.adset.startTime) : NaN;
  const end = spec.adset.endTime ? Date.parse(spec.adset.endTime) : NaN;
  if (spec.adset.startTime && Number.isNaN(start)) p.push('The start date is not a date');
  if (spec.adset.endTime && Number.isNaN(end)) p.push('The end date is not a date');
  if (life && !spec.adset.endTime) p.push('A lifetime budget needs an end date');
  if (!Number.isNaN(start) && !Number.isNaN(end) && end <= start) p.push('The end date is before the start date');
  if (!Number.isNaN(end) && end <= now) p.push('The end date has already passed');
  if (!spec.adset.countries.length) p.push('Choose at least one country');
  if (spec.adset.ageMin > spec.adset.ageMax) p.push('The minimum age is above the maximum age');
  if (spec.campaign.specialAdCategories.includes('HOUSING')) {
    // Meta's housing rules: no age or gender targeting
    if (spec.adset.ageMin !== 18 || spec.adset.ageMax !== 65) p.push('A housing ad cannot target by age: use 18 to 65');
    if (spec.adset.genders.length) p.push('A housing ad cannot target by gender');
  }
  if (!spec.ads.length) p.push('Add at least one ad');
  spec.ads.forEach((ad, i) => {
    const n = `Ad ${i + 1}`;
    if (!ad.name) p.push(`${n} needs a name`);
    if (!/^\d+$/.test(ad.pageId)) p.push(`${n} needs a Facebook Page`);
    if (!ad.message) p.push(`${n} needs its text`);
    if (!ad.image?.attachmentId && !ad.image?.url) p.push(`${n} needs an image`);
    if (spec.campaign.objective === 'OUTCOME_LEADS') {
      if (!ad.leadFormId || !/^\d+$/.test(ad.leadFormId)) p.push(`${n} needs a lead form (a lead campaign collects leads on Facebook)`);
    } else if (!ad.link || !/^https:\/\/\S+$/.test(ad.link)) {
      p.push(`${n} needs a link starting with https://`);
    }
  });
  return p;
}

/**
 * What the draft can spend in one month at most — what budgets are checked against. A daily
 * budget runs every day of the month; a lifetime budget can be spent in full in one month.
 */
export function monthlyCeilingSatang(spec: DraftSpec, daysInMonth = 31): number {
  if (spec.adset.dailyBudgetSatang) return spec.adset.dailyBudgetSatang * daysInMonth;
  return spec.adset.lifetimeBudgetSatang ?? 0;
}

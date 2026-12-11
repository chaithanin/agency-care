/**
 * Who may decide a request — pure rules (Marketing Materials requisition, phase P4).
 *
 * Nobody is named in code (owner, 2026-12-10): the lists come from the `material_role_assignments`
 * table (an administrator edits it) and from who looks after the agency.
 *
 *   Level 1 — the agency's manager. In order, the first non-empty list wins:
 *       1. explicit level-1 assignments for this agency (or for every agency)
 *       2. the Agency Support Managers assigned to this agency
 *       3. every active Agency Support Manager (a cover, so a request is never stranded)
 *   Level 2 — marketing. Explicit level-2 assignments only; one made for this agency or this project beats
 *       one made for everybody. There is no fallback: a level-2 approval that nobody has been told they
 *       may give is a question for an administrator, not something to guess.
 *   Any one person on the list may decide (not all of them).
 *   Being an administrator does NOT make somebody an approver.
 */

export type RoleKey = 'approver_l1' | 'approver_l2' | 'finance';

export interface AssignmentRow { roleKey: RoleKey; userId: string; agencyId: string | null; projectId: string | null }

export interface ApproverContext { agencyId: string; projectId: string | null }

export type ApproverTier = 'explicit' | 'agency-assigned' | 'any-support-manager' | 'none';

export interface Approvers { userIds: string[]; tier: ApproverTier }

const unique = (a: string[]) => [...new Set(a)];

/** An assignment applies to this request when each scope it names matches (a missing scope means "all"). */
export const appliesTo = (a: AssignmentRow, ctx: ApproverContext): boolean =>
  (a.agencyId === null || a.agencyId === ctx.agencyId) && (a.projectId === null || (ctx.projectId !== null && a.projectId === ctx.projectId));

export function approversFor(
  level: 1 | 2,
  rows: AssignmentRow[],
  ctx: ApproverContext,
  supportManagers: { assigned: string[]; all: string[] } = { assigned: [], all: [] },
): Approvers {
  const key: RoleKey = level === 1 ? 'approver_l1' : 'approver_l2';
  const mine = rows.filter((r) => r.roleKey === key && appliesTo(r, ctx));
  if (level === 2) {
    const specific = mine.filter((r) => r.agencyId !== null || r.projectId !== null);
    const chosen = specific.length ? specific : mine;
    return chosen.length ? { userIds: unique(chosen.map((r) => r.userId)), tier: 'explicit' } : { userIds: [], tier: 'none' };
  }
  if (mine.length) return { userIds: unique(mine.map((r) => r.userId)), tier: 'explicit' };
  if (supportManagers.assigned.length) return { userIds: unique(supportManagers.assigned), tier: 'agency-assigned' };
  if (supportManagers.all.length) return { userIds: unique(supportManagers.all), tier: 'any-support-manager' };
  return { userIds: [], tier: 'none' };
}

/** Finance is one list for the whole company; an assignment narrowed to an agency or project narrows who may record for it. */
export function financeFor(rows: AssignmentRow[], ctx: ApproverContext): string[] {
  return unique(rows.filter((r) => r.roleKey === 'finance' && appliesTo(r, ctx)).map((r) => r.userId));
}

/** What an assignment the administrator is adding may look like. */
export function checkAssignment(body: unknown): { ok: true; value: { roleKey: RoleKey; userId: string; agencyId: string | null; projectId: string | null } } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const roleKey = b.roleKey;
  if (roleKey !== 'approver_l1' && roleKey !== 'approver_l2' && roleKey !== 'finance') return { ok: false, error: 'roleKey must be approver_l1, approver_l2 or finance' };
  const userId = typeof b.userId === 'string' ? b.userId.trim() : '';
  if (!userId) return { ok: false, error: 'userId is required' };
  const optional = (v: unknown, label: string): { v: string | null } | { error: string } => {
    if (v === undefined || v === null || v === '') return { v: null };
    if (typeof v !== 'string' || !v.trim() || v.length > 100) return { error: `${label} is not valid` };
    return { v: v.trim() };
  };
  const agency = optional(b.agencyId, 'agencyId');
  if ('error' in agency) return { ok: false, error: agency.error };
  const project = optional(b.projectId, 'projectId');
  if ('error' in project) return { ok: false, error: project.error };
  return { ok: true, value: { roleKey, userId, agencyId: agency.v, projectId: project.v } };
}

/** The settings an administrator may change, with the values each accepts. */
export const SETTING_RULES: Record<string, { check: (v: string) => boolean; hint: string }> = {
  vat_rate_default: { check: (v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, hint: 'a percent from 0 to 100 with up to two decimals, e.g. 7.00' },
  require_payment_before_issue: { check: (v) => v === 'true' || v === 'false', hint: 'true or false' },
  // the person who hands stock over or records a payment may not be the one who gave the level-2 approval of the same round
  separate_duties: { check: (v) => v === 'true' || v === 'false', hint: 'true or false' },
  // a hand-over needs at least one photo or scan of the signed note (the Distribution log's rule); on unless switched off
  require_handover_evidence: { check: (v) => v === 'true' || v === 'false', hint: 'true or false' },
};

export function checkSetting(key: string, value: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const rule = SETTING_RULES[key];
  if (!rule) return { ok: false, error: `Unknown setting "${key}"` };
  const v = typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
  if (!rule.check(v)) return { ok: false, error: `${key} must be ${rule.hint}` };
  return { ok: true, value: v };
}

/** What may be set on a catalogue item for the agencies' screens. Absent fields are left alone. */
export interface ItemSettings {
  agencyVisible?: boolean; pricingType?: 'FREE' | 'PAID'; unitPrice?: string | null; priceIncludesVat?: boolean;
  vatApplicable?: boolean; maxPerRequest?: number | null; lowStockThreshold?: number | null;
}
export function checkItemSettings(body: unknown): { ok: true; value: ItemSettings } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const out: ItemSettings = {};
  const bool = (k: 'agencyVisible' | 'priceIncludesVat' | 'vatApplicable') => {
    if (b[k] === undefined) return null;
    if (typeof b[k] !== 'boolean') return `${k} must be true or false`;
    out[k] = b[k] as boolean; return null;
  };
  for (const k of ['agencyVisible', 'priceIncludesVat', 'vatApplicable'] as const) { const e = bool(k); if (e) return { ok: false, error: e }; }
  if (b.pricingType !== undefined) {
    if (b.pricingType !== 'FREE' && b.pricingType !== 'PAID') return { ok: false, error: 'pricingType must be FREE or PAID' };
    out.pricingType = b.pricingType;
  }
  if (b.unitPrice !== undefined) {
    if (b.unitPrice === null) out.unitPrice = null;
    else if (typeof b.unitPrice === 'string' || typeof b.unitPrice === 'number') {
      const s = String(b.unitPrice).trim();
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return { ok: false, error: 'unitPrice must be an amount with up to two decimals' };
      out.unitPrice = s;
    } else return { ok: false, error: 'unitPrice must be an amount' };
  }
  for (const k of ['maxPerRequest', 'lowStockThreshold'] as const) {
    if (b[k] === undefined) continue;
    if (b[k] === null) { out[k] = null; continue; }
    const v = b[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < (k === 'maxPerRequest' ? 1 : 0) || v > 1_000_000) return { ok: false, error: `${k} must be a whole number${k === 'maxPerRequest' ? ' of at least 1' : ''}` };
    out[k] = v;
  }
  if (out.pricingType === 'PAID' && out.unitPrice === undefined) { /* the price may already be on the item; the service checks the result */ }
  return { ok: true, value: out };
}

/**
 * Publishing an approved ad draft to Meta (2026-11-27, Meta Ads Management Center phase 4).
 * Pure functions: what may happen, and exactly what is sent.
 *
 * The money rules, from the proposal the owner approved:
 *  - only a draft that BOTH steps approved, at its current version, is published;
 *  - everything is created PAUSED at Meta — campaign, ad set and every ad. Nothing spends on publish;
 *  - turning it on is a separate step, by a manager, and is refused unless an APPROVED budget for the
 *    month covers it (spent so far + what this campaign can spend in the month);
 *  - a budget change at Meta may only go DOWN, or back up to what was approved;
 *  - META_WRITES_DISABLED=true stops every write to Meta; reading keeps working;
 *  - every write goes in meta_write_log under an idempotency key, so a retry continues where the last
 *    attempt stopped instead of creating a second campaign.
 */
import { can, type RoleHolder } from '../common/role-access';
import type { DraftAd, DraftSpec, Decision } from './marketing-plan.rules';
import { currentDecisions } from './marketing-plan.rules';

/** Publish, turn on, pause and change budget: a manager (the "marketing manager" of the proposal). */
export const PUBLISHER_ROLES = ['manager', 'super_admin'] as const;

export const writesDisabled = () => process.env.META_WRITES_DISABLED === 'true';

/** Why this person cannot publish this draft now, or null. */
export function whyNotPublish(
  user: RoleHolder | null | undefined,
  draft: { state: string; version: number },
  decisions: Decision[],
  ctx: { scopes: readonly string[]; currency: string | null | undefined; hasToken: boolean },
): string | null {
  if (writesDisabled()) return 'Writing to Meta is switched off on the server (META_WRITES_DISABLED)';
  if (!can(user, PUBLISHER_ROLES)) return 'A manager publishes';
  if (draft.state === 'published') return 'It is already published';
  if (draft.state !== 'approved') return 'Only a draft that both steps approved is published';
  const cur = currentDecisions(decisions, draft.version);
  const ok = (s: number) => cur.some((d) => d.step === s && d.decision === 'approved');
  if (!ok(1) || !ok(2)) return 'This version does not have both approvals';
  if (!ctx.hasToken) return 'Meta is not connected';
  if (!ctx.scopes.includes('ads_management')) return 'The Meta token has no ads_management permission yet (phase 4 adds it)';
  if ((ctx.currency ?? '').toUpperCase() !== 'THB') return `Budgets are in baht; this ad account is in ${ctx.currency || 'an unknown currency'}`;
  return null;
}

/** The step names, in the order they run. A key per step makes a retry resume, not repeat. */
export type WriteStep = 'image' | 'campaign' | 'adset' | 'creative' | 'ad' | 'status' | 'budget' | 'audience' | 'audience_users'
  // Social Center official publishing (2026-11-27, phase 5)
  | 'social_post' | 'social_photo' | 'social_container' | 'social_publish';
export const writeKey = (draftId: string, version: number, step: WriteStep, index = 0, extra = '') =>
  `draft:${draftId}:v${version}:${step}:${index}${extra ? `:${extra}` : ''}`;

/** What Meta optimises for, per objective — the defaults Ads Manager itself uses. */
export function optimizationFor(objective: string): { optimization_goal: string; billing_event: string } {
  switch (objective) {
    case 'OUTCOME_LEADS': return { optimization_goal: 'LEAD_GENERATION', billing_event: 'IMPRESSIONS' };
    case 'OUTCOME_TRAFFIC': return { optimization_goal: 'LINK_CLICKS', billing_event: 'IMPRESSIONS' };
    case 'OUTCOME_ENGAGEMENT': return { optimization_goal: 'POST_ENGAGEMENT', billing_event: 'IMPRESSIONS' };
    default: return { optimization_goal: 'REACH', billing_event: 'IMPRESSIONS' };
  }
}

/** Form fields for POST /act_{id}/campaigns. Always PAUSED. */
export function campaignParams(spec: DraftSpec): Record<string, string> {
  return {
    name: spec.campaign.name,
    objective: spec.campaign.objective,
    status: 'PAUSED',
    special_ad_categories: JSON.stringify(spec.campaign.specialAdCategories),
    buying_type: 'AUCTION',
  };
}

/** Form fields for POST /act_{id}/adsets. Always PAUSED. Budgets are satang = THB minor units. */
export function adsetParams(spec: DraftSpec, campaignId: string): Record<string, string> {
  const a = spec.adset;
  const targeting: Record<string, unknown> = { geo_locations: { countries: a.countries }, age_min: a.ageMin, age_max: a.ageMax };
  if (a.genders.length) targeting.genders = a.genders;
  const p: Record<string, string> = {
    name: a.name,
    campaign_id: campaignId,
    status: 'PAUSED',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    targeting: JSON.stringify(targeting),
    ...optimizationFor(spec.campaign.objective),
  };
  if (a.dailyBudgetSatang) p.daily_budget = String(a.dailyBudgetSatang);
  if (a.lifetimeBudgetSatang) p.lifetime_budget = String(a.lifetimeBudgetSatang);
  if (a.startTime) p.start_time = a.startTime;
  if (a.endTime) p.end_time = a.endTime;
  if (spec.campaign.objective === 'OUTCOME_LEADS') {
    const pageId = spec.ads[0]?.pageId;
    p.promoted_object = JSON.stringify({ page_id: pageId });
    p.destination_type = 'ON_AD';
  }
  return p;
}

/** Meta's own placeholder link for an instant-form ad, as in its Lead Ads documentation. */
export const LEAD_AD_LINK = 'http://fb.me/';

/** Form fields for POST /act_{id}/adcreatives. */
export function creativeParams(ad: DraftAd, imageHash: string, objective: string): Record<string, string> {
  const leads = objective === 'OUTCOME_LEADS';
  const link = leads ? LEAD_AD_LINK : (ad.link ?? '');
  const linkData: Record<string, unknown> = {
    image_hash: imageHash,
    message: ad.message,
    link,
    call_to_action: { type: ad.cta, value: leads ? { lead_gen_form_id: ad.leadFormId } : { link } },
  };
  if (ad.headline) linkData.name = ad.headline;
  if (ad.description) linkData.description = ad.description;
  const story: Record<string, unknown> = { page_id: ad.pageId, link_data: linkData };
  if (ad.instagramId) story.instagram_actor_id = ad.instagramId;
  return { name: ad.name, object_story_spec: JSON.stringify(story) };
}

/** Form fields for POST /act_{id}/ads. Always PAUSED. */
export const adParams = (ad: DraftAd, adsetId: string, creativeId: string): Record<string, string> => ({
  name: ad.name, adset_id: adsetId, creative: JSON.stringify({ creative_id: creativeId }), status: 'PAUSED',
});

/**
 * May it be turned on? Every approved budget that covers this account in the month must still fit
 * what it has spent plus what this campaign can spend; and at least ONE approved budget must exist.
 */
export function whyNotActivate(lines: { budget: string; approved: number | null; spent: number | null; fits: boolean | null }[]): string | null {
  const approved = lines.filter((l) => l.approved != null);
  if (!approved.length) return 'No approved budget covers this ad account this month — approve a budget first';
  const over = approved.filter((l) => l.fits === false);
  if (over.length) return `It does not fit the approved budget: ${over.map((l) => l.budget).join(', ')}`;
  return null;
}

/**
 * A new daily or lifetime budget for a published ad set: down any time, up only back to what both
 * steps approved. Anything above that is a new draft.
 */
export function whyNotBudget(newSatang: number | null, approvedSatang: number | null | undefined): string | null {
  if (!newSatang || newSatang <= 0) return 'The budget must be more than 0 baht';
  if (!approvedSatang) return 'This campaign has no approved budget to compare with';
  if (newSatang > approvedSatang) return `More than the approved ${approvedSatang / 100} baht needs a new draft and its approvals`;
  return null;
}

/** Strip anything secret-looking before a request is kept in the write log. */
export function loggable(params: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) out[k] = /token|proof|bytes/i.test(k) ? '[omitted]' : v.slice(0, 2000);
  return out;
}

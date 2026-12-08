/**
 * The Activity Calendar page's ONE list of categories - the Calendar tab, the All Appointments tab
 * and the Overview all offer these and mean the same thing by them (owner, 2026-11-18: "show all
 * categories here including customer activities, customer plan appointment and all").
 *
 * The SERVER decides which category an item is in (api/src/appointment/activity-category.ts holds
 * the rule) and stamps it on every item as `category`; this file only holds the keys, the words
 * and the colours for the pickers. api/test/appointment/activity-category.spec.ts checks that the
 * keys, labels and sources here are exactly the server's - the api cannot import from web.
 *
 * `sources` says which kinds of item can be in a category. The Overview and All Appointments hold
 * appointments and visit plans only; office visits, next plans and tasks are on the Calendar alone,
 * so their categories are shown there as "Calendar only" rather than offered as a filter that
 * would always answer zero. (Customer Visit is also a plan reported as Old Customer, 2026-12-08.)
 *
 * This module imports nothing, so a test can load it.
 */

export type ActivitySource = 'appointment' | 'site_visit' | 'office_visit' | 'task' | 'next_plan';

export const ACTIVITY_CATEGORIES = [
  { key: 'marina_office', label: 'Visit Marina Office', sources: ['appointment'], color: '#0F766E' },
  { key: 'online_meeting', label: 'Online Meeting', sources: ['appointment'], color: '#0369A1' },
  { key: 'project_visit', label: 'Project Visit', sources: ['appointment'], color: '#B45309' },
  { key: 'showroom', label: 'Showroom Meeting', sources: ['appointment'], color: '#2563EB' },
  { key: 'agency_visit', label: 'Visit Agency', sources: ['appointment', 'site_visit'], color: '#16A34A' },
  { key: 'call_text', label: 'Call / Text', sources: ['appointment', 'site_visit'], color: '#7030A0' },
  { key: 'bring_customer', label: 'Bring Customer', sources: ['appointment', 'site_visit'], color: '#E91E63' },
  { key: 'training', label: 'Training / Event', sources: ['appointment', 'site_visit'], color: '#D97706' },
  { key: 'contract', label: 'Contract', sources: ['appointment'], color: '#DC2626' },
  { key: 'marketing', label: 'Marketing', sources: ['appointment'], color: '#7C3AED' },
  { key: 'follow_up', label: 'Follow-up', sources: ['appointment'], color: '#EA580C' },
  { key: 'customer_visit', label: 'Customer Visit', sources: ['office_visit', 'site_visit'], color: '#0EA5E9' },
  { key: 'customer_next_plan', label: 'Customer Next Plan', sources: ['next_plan'], color: '#0D9488' },
  { key: 'task', label: 'Task', sources: ['task'], color: '#64748B' },
] as const satisfies readonly { key: string; label: string; sources: readonly ActivitySource[]; color: string }[];

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number]['key'];

/** What the Overview and the All Appointments list hold. */
export const LIST_SOURCES: readonly ActivitySource[] = ['appointment', 'site_visit'];

/** True when an item of one of `sources` can be in this category. */
export function categoryFits(key: string, sources: readonly ActivitySource[]): boolean {
  const c = ACTIVITY_CATEGORIES.find((x) => x.key === key);
  return !!c && (c.sources as readonly ActivitySource[]).some((s) => sources.includes(s));
}

export function activityCategoryLabel(key?: string | null): string {
  return ACTIVITY_CATEGORIES.find((c) => c.key === key)?.label ?? '';
}

export function activityCategoryColor(key?: string | null): string {
  return ACTIVITY_CATEGORIES.find((c) => c.key === key)?.color ?? '#64748B';
}

/** "All categories" / "Visit Agency" / "3 categories" - what a multi-select shows when closed. */
export function categoriesSummary(keys: readonly string[]): string {
  if (!keys.length) return 'All categories';
  if (keys.length === 1) return activityCategoryLabel(keys[0]) || '1 category';
  return `${keys.length} categories`;
}

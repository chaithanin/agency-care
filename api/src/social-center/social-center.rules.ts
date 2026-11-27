/**
 * Social Media Management Center (owner, 2026-11-27). Pure rules shared by every phase.
 *
 * The one fact everything here is built around: Meta's APIs cannot post to a Facebook personal
 * profile or an Instagram personal account. Those accounts are MANUAL records - the system prepares
 * a post for them and a person publishes it and confirms. A manual record is never an API
 * connection, holds no credential of any kind, and never enters the API publishing queue.
 */
import { can, type RoleHolder } from '../common/role-access';

/** Who reaches the Social Center at all (the same four roles as /social and /marketing-center). */
export const SOCIAL_CENTER_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;
/** Who manages account records, groups and assignees (owner: every manager may). */
export const ACCOUNT_MANAGER_ROLES = ['admin', 'super_admin', 'manager'] as const;
export const canManageAccounts = (u: RoleHolder | null | undefined) => can(u, ACCOUNT_MANAGER_ROLES);
/** Marketing staff work only on the accounts assigned to them; managers on all. */
export const ALL_ACCOUNTS_ROLES = ['admin', 'super_admin', 'manager'] as const;
export const seesAllAccounts = (u: RoleHolder | null | undefined) => can(u, ALL_ACCOUNTS_ROLES);

/**
 * How an account is reached.
 *  manual - a personal profile or personal account: guided publishing only;
 *  meta   - a Facebook Page or Instagram professional account enabled on Settings -> Meta (phase 5);
 *  oauth  - the older Social Media module's own connections (and its mock accounts). Not shown here.
 */
export const CONNECTION_TYPES = ['manual', 'meta', 'oauth'] as const;
export type ConnectionType = (typeof CONNECTION_TYPES)[number];

export const MANUAL_TYPES = {
  facebook_profile: { platform: 'facebook', label: 'Facebook personal profile', hosts: ['facebook.com', 'fb.com', 'm.facebook.com', 'www.facebook.com', 'web.facebook.com'] },
  instagram_personal: { platform: 'instagram', label: 'Instagram personal account', hosts: ['instagram.com', 'www.instagram.com'] },
} as const;
export type ManualType = keyof typeof MANUAL_TYPES;
export const isManualType = (v: unknown): v is ManualType => typeof v === 'string' && v in MANUAL_TYPES;

/** Every account type in words, manual and connected alike. */
export const TYPE_LABEL: Record<string, string> = {
  facebook_profile: MANUAL_TYPES.facebook_profile.label, instagram_personal: MANUAL_TYPES.instagram_personal.label,
  facebook_page: 'Facebook Page', instagram_professional: 'Instagram professional account',
};

/** Words that would mean a credential is being kept. No column or field of a manual account may be named so. */
export const CREDENTIAL_WORDS = /pass(word)?|cookie|session|token|secret|otp|2fa|login/i;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A link to the account on its own platform, or null with nothing typed. Refuses another site. */
export function profileUrlProblem(type: ManualType, url: string): string | null {
  if (!url) return null;
  let u: URL;
  try { u = new URL(url); } catch { return 'The profile link is not a link'; }
  if (u.protocol !== 'https:') return 'The profile link must start with https://';
  const hosts = MANUAL_TYPES[type].hosts as readonly string[];
  if (!hosts.includes(u.hostname.toLowerCase())) return `The profile link must be on ${hosts[0]}`;
  return null;
}

export interface ManualAccountInput {
  accountType: ManualType; displayName: string; handle: string | null; profileUrl: string | null; ownerName: string | null; notes: string | null;
}

/** What the form sent → a manual account, with every problem in words. Unknown keys are dropped. */
export function cleanManualAccount(raw: unknown): { value: ManualAccountInput | null; problems: string[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const accountType = isManualType(r.accountType) ? r.accountType : null;
  if (!accountType) problems.push('Choose Facebook personal profile or Instagram personal account');
  const displayName = str(r.displayName, 120);
  if (!displayName) problems.push('The account needs a name');
  const handle = str(r.handle, 80).replace(/^@/, '') || null;
  if (handle && !/^[A-Za-z0-9._-]+$/.test(handle)) problems.push('The handle may hold letters, digits, dot, dash and underscore only');
  const profileUrl = str(r.profileUrl, 500) || null;
  if (accountType && profileUrl) { const p = profileUrlProblem(accountType, profileUrl); if (p) problems.push(p); }
  for (const k of Object.keys(r)) if (CREDENTIAL_WORDS.test(k)) problems.push('Passwords, cookies and sign-in details are never stored here');
  if (problems.length) return { value: null, problems: [...new Set(problems)] };
  return { value: { accountType: accountType!, displayName, handle, profileUrl, ownerName: str(r.ownerName, 120) || null, notes: str(r.notes, 2000) || null }, problems };
}

export const GROUP_KINDS = ['campaign', 'brand', 'project', 'team'] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];

/**
 * A pasted CSV (Excel "Save as CSV" or Google Sheets) → rows. The header names the columns, in any
 * order: type, name, handle, profile_url, owner, notes, groups (separated by ;), assignee (email).
 * Quoted fields with commas and doubled quotes are understood.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** The CSV's words for a type → our type. */
export function typeFromCsv(v: string): ManualType | null {
  const t = v.trim().toLowerCase();
  if (['facebook', 'fb', 'facebook_profile', 'facebook profile', 'facebook personal profile'].includes(t)) return 'facebook_profile';
  if (['instagram', 'ig', 'instagram_personal', 'instagram personal', 'instagram personal account'].includes(t)) return 'instagram_personal';
  return null;
}

export const BULK_ACTIONS = ['add_group', 'remove_group', 'assign', 'unassign', 'deactivate', 'activate'] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];
export const MAX_BULK = 500;

/**
 * Customer-list audiences at Meta (2026-11-27, Meta Ads Management Center phase 5). Pure functions.
 *
 * Owner (27 Nov): only customers whose marketing consent is recorded are ever in an audience, and
 * only as SHA-256 hashes of a normalised email and phone. The filter below chooses AMONG those
 * customers; it can never widen past consent.
 */
import { normEmail, normPhone, sha256 } from './meta-capi.rules';

export interface AudienceFilter {
  pipeline: 'all' | 'lead' | 'prospect' | 'customer';
  projects: string[];
  channels: string[];
  createdWithinDays: number | null;
}

export function cleanFilter(raw: unknown): AudienceFilter {
  const r = (raw ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, 20) : []);
  const days = Number(r.createdWithinDays);
  return {
    pipeline: ['lead', 'prospect', 'customer'].includes(String(r.pipeline)) ? (String(r.pipeline) as AudienceFilter['pipeline']) : 'all',
    projects: list(r.projects),
    channels: list(r.channels).map((c) => c.toLowerCase()),
    createdWithinDays: Number.isInteger(days) && days > 0 && days <= 3650 ? days : null,
  };
}

/** The database filter: consent ALWAYS, then what was chosen. */
export function audienceWhere(f: AudienceFilter, now = Date.now()): Record<string, unknown> {
  const w: Record<string, unknown> = { marketingConsent: true };
  if (f.pipeline !== 'all') w.primaryType = f.pipeline;
  if (f.projects.length) w.interestedProjects = { hasSome: f.projects };
  if (f.channels.length) w.onlineChannel = { in: f.channels };
  if (f.createdWithinDays) w.createdAt = { gte: new Date(now - f.createdWithinDays * 86_400_000) };
  return w;
}

export const AUDIENCE_SCHEMA = ['EMAIL', 'PHONE'] as const;

/** One customer → one row of hashes, or null when there is nothing to match on. Never a raw value. */
export function audienceRow(c: { email: string | null; phone: string | null; mobile: string | null }): [string, string] | null {
  const em = normEmail(c.email);
  const ph = normPhone(c.mobile) ?? normPhone(c.phone);
  if (!em && !ph) return null;
  return [em ? sha256(em) : '', ph ? sha256(ph) : ''];
}

/** Lookalike: a country and a size between 1 % and 10 % of that country. */
export function cleanLookalike(raw: unknown): { country: string; ratio: number } | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const country = String(r.country ?? '').toUpperCase();
  const ratio = Number(r.ratio);
  if (!/^[A-Z]{2}$/.test(country) || !Number.isFinite(ratio) || ratio < 0.01 || ratio > 0.1) return null;
  return { country, ratio: Math.round(ratio * 100) / 100 };
}

/** Meta takes at most 10,000 rows per call. */
export const AUDIENCE_BATCH = 10_000;
export function batches<T>(rows: T[], size = AUDIENCE_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

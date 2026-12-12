import { EvtError, bad } from './events.util';

/** Tiny hand-rolled validators (the codebase uses `body: any` + service checks; no new validation dependency). */
export const str = (v: unknown, field: string, o: { min?: number; max?: number; optional?: boolean } = {}): string | undefined => {
  if (v === undefined || v === null || v === '') { if (o.optional) return undefined; throw bad('VALIDATION', `${field} is required`, { field }); }
  if (typeof v !== 'string') throw bad('VALIDATION', `${field} must be a string`, { field });
  const s = v.trim();
  if (o.min !== undefined && s.length < o.min) throw bad('VALIDATION', `${field} is too short`, { field });
  if (s.length > (o.max ?? 500)) throw bad('VALIDATION', `${field} is too long`, { field });
  return s;
};
export const int = (v: unknown, field: string, o: { min?: number; max?: number; def?: number } = {}): number => {
  if (v === undefined || v === null || v === '') { if (o.def !== undefined) return o.def; throw bad('VALIDATION', `${field} is required`, { field }); }
  const n = Number(v);
  if (!Number.isInteger(n) || n < (o.min ?? -Infinity) || n > (o.max ?? Infinity)) throw bad('VALIDATION', `${field} is invalid`, { field });
  return n;
};
export const date = (v: unknown, field: string, optional = false): Date | undefined => {
  if (v === undefined || v === null || v === '') { if (optional) return undefined; throw bad('VALIDATION', `${field} is required`, { field }); }
  const d = new Date(v as string);
  if (isNaN(d.getTime())) throw bad('VALIDATION', `${field} is not a valid date`, { field });
  return d;
};
export const strArray = (v: unknown, field: string, max: number): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max) throw bad('VALIDATION', `${field} must be a list of at most ${max}`, { field });
  return v.map((x) => str(x, field, { max: 120 })!).filter(Boolean);
};
/** Companions: each has a name and (optionally) a phone. Plain strings are still accepted (names only). */
export const companionList = (v: unknown, max: number): { name: string; phone: string | null }[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max) throw bad('VALIDATION', `companions must be a list of at most ${max}`, { field: 'companions' });
  return v.map((x) => (typeof x === 'string' ? { name: x, phone: undefined } : (x ?? {}) as { name?: unknown; phone?: unknown }))
    .map((x) => ({ name: str(x.name, 'companions.name', { max: 120, optional: true }) ?? '', phone: str(x.phone, 'companions.phone', { max: 20, optional: true }) ?? null }))
    .filter((x) => x.name);
};
export const EVENT_STATUSES = ['draft', 'published', 'closed', 'completed', 'cancelled'] as const;
export type EventStatus = typeof EVENT_STATUSES[number];
export { EvtError };

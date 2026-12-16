import type { PrismaClient } from '@prisma/client';
import { numbersToKeep, orderPhones, type NumberToKeep, type PhoneSource, type StoredPhone } from './customer-phones.rules';

/**
 * Reading and writing `customer_phones` (customer-phones.rules.ts says what goes in). Every reader
 * here is soft: the table is new, and a start whose migration failed, or an older test double, must
 * leave every screen and import working exactly as before. A read that fails is "no further numbers";
 * a write that fails is logged by the caller and nothing else stops.
 */

export type PhonesDb = Pick<PrismaClient, 'customerPhone'>;
type OnError = (e: unknown) => void;

/** Never throws, not even when the delegate is missing (a test double that predates the table). */
const soft = <T>(p: () => Promise<T>, fallback: T, onError?: OnError): Promise<T> =>
  Promise.resolve().then(p).catch((e) => { onError?.(e); return fallback; });

const SHOWN = { id: true, customerLeadId: true, number: true, normalized: true, kind: true, label: true, isPrimary: true, source: true, createdAt: true } as const;

/** The further numbers of these customers, primary first. Null when they could not be read. */
export async function readStoredPhones(db: PhonesDb, ids: string[], onError?: OnError): Promise<Map<string, StoredPhone[]> | null> {
  if (!ids.length) return new Map();
  const rows = await soft(() => db.customerPhone.findMany({ where: { customerLeadId: { in: ids } }, select: SHOWN }), null, onError);
  if (!rows) return null;
  const out = new Map<string, StoredPhone[]>(ids.map((id) => [id, []]));
  for (const { customerLeadId, ...r } of rows) out.get(customerLeadId)?.push(r);
  for (const [id, list] of out) out.set(id, orderPhones(list));
  return out;
}

/** Every stored number, as its key: what the import / inbox matching adds to the customers' own two. */
export function readAllPhoneKeys(db: PhonesDb, onError?: OnError): Promise<{ customerLeadId: string; normalized: string }[]> {
  return soft(() => db.customerPhone.findMany({ select: { customerLeadId: true, normalized: true } }), [], onError);
}

/** The customers who have one of these numbers stored (keys from customer-phones.rules.ts normalizePhone). */
export function customersWithNumbers(
  db: PhonesDb, keys: string[], opts: { excludeId?: string; take?: number } = {}, onError?: OnError,
): Promise<{ customerLeadId: string; number: string; normalized: string }[]> {
  if (!keys.length) return Promise.resolve([]);
  return soft(() => db.customerPhone.findMany({
    where: { normalized: { in: keys }, ...(opts.excludeId ? { customerLeadId: { not: opts.excludeId } } : {}) },
    select: { customerLeadId: true, number: true, normalized: true },
    orderBy: { createdAt: 'asc' },
    take: opts.take ?? 50,
  }), [], onError);
}

/** The stored numbers of these customers, for a check that needs only their digits (the last-4 rule). */
export function numbersOf(db: PhonesDb, ids: string[], onError?: OnError): Promise<{ customerLeadId: string; number: string }[]> {
  if (!ids.length) return Promise.resolve([]);
  return soft(() => db.customerPhone.findMany({ where: { customerLeadId: { in: ids } }, select: { customerLeadId: true, number: true } }), [], onError);
}

/**
 * Keep the numbers an import or a conversation brings that the customer does not have yet
 * (numbersToKeep), idempotently: the unique (customer, number) index makes a second run, or two at
 * once, write nothing. `own` is the customer's Telephone and Mobile as they will be after the caller's
 * own write. Returns the keys it added (for an Undo to take away again); a number another run wrote in
 * the same instant is skipped by the database and may be listed too. Never throws.
 */
export async function keepNumbers(
  db: PhonesDb,
  customerLeadId: string,
  own: { phone?: string | null; mobile?: string | null },
  numbers: NumberToKeep[],
  source: PhoneSource,
  opts: { createdById?: string | null; onError?: OnError } = {},
): Promise<string[]> {
  if (!numbers.some((n) => typeof n.number === 'string' && n.number.trim())) return [];
  // only a number that could be new needs the stored ones read
  if (!numbersToKeep(own, [], numbers, source).length) return [];
  const stored = await soft(
    () => db.customerPhone.findMany({ where: { customerLeadId }, select: { normalized: true } }).then((rows) => rows.map((r) => r.normalized)),
    null as string[] | null, opts.onError,
  );
  if (!stored) return [];
  const rows = numbersToKeep(own, stored, numbers, source);
  if (!rows.length) return [];
  const made = await soft(
    () => db.customerPhone.createMany({
      data: rows.map((r) => ({ ...r, customerLeadId, createdById: opts.createdById ?? null })),
      skipDuplicates: true,
    }),
    null, opts.onError,
  );
  return made ? rows.map((r) => r.normalized) : [];
}

/** The customer's Telephone and Mobile now, read for keepNumbers when the caller does not have them. */
export async function keepNumbersFor(
  db: PhonesDb & Pick<PrismaClient, 'customerLead'>,
  customerLeadId: string,
  numbers: NumberToKeep[],
  source: PhoneSource,
  opts: { createdById?: string | null; onError?: OnError } = {},
): Promise<string[]> {
  const own = await soft(() => db.customerLead.findUnique({ where: { id: customerLeadId }, select: { phone: true, mobile: true } }), null, opts.onError);
  if (!own) return [];
  return keepNumbers(db, customerLeadId, own, numbers, source, opts);
}

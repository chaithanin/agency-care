/**
 * Every name an agency has been known by (FR02).
 *
 * `AgencyLead` holds no agencyId, so the only link between an agency and its deposits is the
 * lead's agency name as TEXT. That makes a rename destructive in a way a stale label is not: after
 * it, nothing matches the new name and the deposits simply stop appearing, with no error and
 * nothing on screen to say rows are missing.
 *
 * An agency update already records `metadata.before` / `metadata.after` for the fields it changed,
 * so the names an agency used to have are in the audit log. This reads them back, which is why no
 * column and no backfill are needed.
 *
 * The metadata is untyped JSON written by past versions of the code, so every shape has to be
 * tolerated: a missing key, a null, a number, a name that is only whitespace. Any of those
 * reaching the `in` clause as-is would either throw or, worse, match nothing.
 */

export type NameAudit = { metadata?: unknown };

export function agencyNamesEverUsed(current: string | null | undefined, audits: NameAudit[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const add = (v: unknown) => {
    if (typeof v !== 'string') return;
    const name = v.trim();
    if (!name) return;
    // Case-insensitive de-duplication, but the name is matched as it was STORED: a lead row holds
    // the exact text, and lowercasing it here would stop it matching at all.
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  };

  // The current name first: it is the one that matches for every agency that was never renamed.
  add(current);

  for (const a of audits ?? []) {
    const m = a?.metadata as { before?: { name?: unknown }; after?: { name?: unknown } } | null | undefined;
    add(m?.before?.name);
    add(m?.after?.name);
  }

  return out;
}

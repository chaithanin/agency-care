/**
 * Start-up database steps: skip the ones the database already has (owner, 2027-01-01: "Both A and B").
 *
 * ## Why
 *
 * Every instance runs `PrismaService.applyPendingMigrations()` when it starts: 1,433 statements, one
 * after another (counted on 2027-01-01 by running it against a recording fake). 1,070 of them (75%)
 * ask for something that is already there on any database that has started this app before:
 *
 *     398  CREATE INDEX IF NOT EXISTS
 *     387  ALTER TABLE ... ADD COLUMN IF NOT EXISTS
 *     226  CREATE TABLE IF NOT EXISTS
 *      37  ALTER TABLE ... ADD CONSTRAINT        <- each one an "already exists" ERROR in Cloud SQL
 *      16  ALTER TYPE ... ADD VALUE IF NOT EXISTS
 *
 * Each still costs a round trip. On 30-31 Dec a new revision took 444-552 s to get through them, against
 * about 55 s before. The cause was CPU throttling. Cloud Run gives an instance CPU only while it is
 * serving a request, and the canary checks had stopped calling the new revision while its steps ran.
 * So each statement took about 0.3 s. Fewer round trips make that cheaper, whatever the CPU.
 *
 * ## What it does
 *
 * One query reads the catalog first: the tables and indexes, columns, constraints and enum values in
 * the current schema. A statement is skipped only when it has one of the five forms above AND the
 * catalog says its object is already there. PostgreSQL itself does nothing in that case: it skips
 * with a notice, or, for ADD CONSTRAINT, it raises the "already exists" error that every caller
 * swallows. A skipped statement resolves to 0, as a DDL statement does.
 *
 * Everything else runs exactly as before, in the same order, with the same error handling. That
 * includes seeds, backfills, ALTER COLUMN, DO blocks, any statement with parameters, a schema-
 * qualified name or a comment, and anything this file cannot read with certainty.
 *
 * ## The one thing that could make it wrong, and how it is closed
 *
 * The catalog is read once, so it could go out of date if a step REMOVES something that a later step
 * creates again. The four CHECK constraints are dropped and re-added on every start, and they are
 * exactly that case. So every statement that runs is looked at first:
 *
 * - a `DROP CONSTRAINT` or `DROP INDEX` with a plain name: that object is forgotten, and the re-add
 *   runs;
 * - `ALTER COLUMN ... DROP NOT NULL` / `DROP DEFAULT`: nothing is removed, so nothing changes;
 * - any other DROP or RENAME (a column, a table, CASCADE, anything unreadable): skipping stops for the
 *   rest of the run, and every later statement runs.
 *
 * On a fresh database the catalog is empty, so nothing is skipped and every statement runs.
 * test/fixes/startup-skip-applied.spec.ts checks that against the real list of statements.
 *
 * Switch: STARTUP_SKIP_APPLIED=off runs every statement as before, with no catalog read.
 */

/** Env switch. Only the exact word "off" turns it off. */
export const STARTUP_SKIP_ENV = 'STARTUP_SKIP_APPLIED';

export function startupSkipEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[STARTUP_SKIP_ENV] !== 'off';
}

/**
 * The catalog, in ONE round trip. Each row is (kind, a, b):
 *   r = a relation (table, index, view, sequence...) named `a`
 *   c = column `b` of table `a`
 *   k = constraint `b` on table `a`
 *   e = value `b` of enum type `a`
 * Only the current schema: an unqualified name is created there and found there first.
 */
export const CATALOG_SQL = `
SELECT 'r' AS kind, c.relname::text AS a, NULL::text AS b
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = current_schema()
UNION ALL
SELECT 'c', c.relname::text, a.attname::text
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
UNION ALL
SELECT 'k', c.relname::text, con.conname::text
  FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = current_schema()
UNION ALL
SELECT 'e', t.typname::text, e.enumlabel::text
  FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace
 WHERE n.nspname = current_schema()`;

export interface CatalogRow { kind: string; a: string; b: string | null }

/** What one statement creates, when it only creates something if it is missing. */
export type CreateTarget =
  | { kind: 'relation'; name: string; on?: string }
  | { kind: 'columns'; table: string; columns: string[] }
  | { kind: 'constraint'; table: string; name: string }
  | { kind: 'enum'; type: string; value: string };

/** What a statement that runs may remove. */
export type Removal =
  | { kind: 'none' }
  | { kind: 'forget'; relations: string[]; constraints: Array<{ table: string; name: string }> }
  | { kind: 'unknown' };

// ---- reading SQL, strictly ---------------------------------------------------------------------

/** A "name" or a plain name. Quoted is exact; plain folds to lower case, as PostgreSQL does. */
const IDENT = String.raw`(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*))`;

function identOf(quoted: string | undefined, plain: string | undefined): string | null {
  if (quoted !== undefined) return quoted.includes('""') ? null : quoted; // an escaped quote: not worth guessing
  if (plain !== undefined) return plain.toLowerCase();
  return null;
}

/**
 * Split at top-level commas (outside quotes and brackets), and say whether the text holds a `;` or a
 * comment outside quotes. Either of those means "do not skip".
 */
function scan(sql: string): { parts: string[]; unsafe: boolean } {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  let unsafe = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      if (ch === quote) {
        if (sql[i + 1] === quote) { i++; continue; } // '' or "" inside a quote
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === '$' && /^\$[A-Za-z_0-9]*\$/.test(sql.slice(i))) { unsafe = true; continue; } // dollar quoting
    if (ch === '-' && sql[i + 1] === '-') unsafe = true;
    if (ch === '/' && sql[i + 1] === '*') unsafe = true;
    if (ch === ';' && sql.slice(i + 1).trim() !== '') unsafe = true;
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { parts.push(sql.slice(start, i)); start = i + 1; }
  }
  if (quote || depth !== 0) unsafe = true;
  parts.push(sql.slice(start));
  return { parts: parts.map((p) => p.trim().replace(/;\s*$/, '').trim()), unsafe };
}

const CREATE_TABLE = new RegExp(String.raw`^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+${IDENT}\s*\(`, 'i');
const CREATE_INDEX = new RegExp(
  String.raw`^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?IF\s+NOT\s+EXISTS\s+${IDENT}\s+ON\s+(?:ONLY\s+)?${IDENT}\s*(?:USING\s+\w+\s*)?\(`,
  'i',
);
const ALTER_TABLE = new RegExp(String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?${IDENT}\s+([\s\S]+)$`, 'i');
const ADD_COLUMN = new RegExp(String.raw`^ADD\s+(?:COLUMN\s+)?IF\s+NOT\s+EXISTS\s+${IDENT}\s+\S`, 'i');
const ADD_CONSTRAINT = new RegExp(String.raw`^ADD\s+CONSTRAINT\s+${IDENT}\s+\S`, 'i');
const ADD_ENUM_VALUE = new RegExp(
  String.raw`^ALTER\s+TYPE\s+${IDENT}\s+ADD\s+VALUE\s+IF\s+NOT\s+EXISTS\s+'((?:[^']|'')*)'(?:\s+(?:BEFORE|AFTER)\s+'(?:[^']|'')*')?$`,
  'i',
);

/**
 * The object a statement creates when it is missing, or null when the statement is anything else, or
 * cannot be read with certainty. Null always means "run it".
 */
export function parseCreateIfMissing(raw: string): CreateTarget | null {
  const sql = raw.trim();
  const { parts, unsafe } = scan(sql);
  if (unsafe) return null;

  let m = CREATE_TABLE.exec(sql);
  if (m) {
    const name = identOf(m[1], m[2]);
    return name ? { kind: 'relation', name } : null;
  }
  m = CREATE_INDEX.exec(sql);
  if (m) {
    const name = identOf(m[1], m[2]);
    const on = identOf(m[3], m[4]);
    return name && on ? { kind: 'relation', name, on } : null;
  }
  m = ADD_ENUM_VALUE.exec(sql.replace(/;\s*$/, ''));
  if (m) {
    const type = identOf(m[1], m[2]);
    return type ? { kind: 'enum', type, value: m[3].replace(/''/g, "'") } : null;
  }
  m = ALTER_TABLE.exec(sql);
  if (m) {
    const table = identOf(m[1], m[2]);
    if (!table) return null;
    // parts[0] still begins with `ALTER TABLE "x" `; cut it back to the first clause
    const clauses = [m[3], ...parts.slice(1)];
    clauses[0] = scan(m[3]).parts[0];
    if (clauses.length === 1) {
      const c = ADD_CONSTRAINT.exec(clauses[0]);
      if (c) {
        const name = identOf(c[1], c[2]);
        return name ? { kind: 'constraint', table, name } : null;
      }
    }
    const columns: string[] = [];
    for (const clause of clauses) {
      const c = ADD_COLUMN.exec(clause);
      if (!c) return null; // one clause of another kind: run the whole statement
      const col = identOf(c[1], c[2]);
      if (!col) return null;
      columns.push(col);
    }
    return { kind: 'columns', table, columns };
  }
  return null;
}

const DROP_OR_RENAME = /\b(DROP|RENAME)\b/i;
/** DROP or RENAME as a word of the statement, not inside a 'text' or a "name". */
function mentionsDropOrRename(sql: string): boolean {
  return DROP_OR_RENAME.test(sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""'));
}
const HARMLESS_DROP = new RegExp(
  String.raw`^ALTER\s+(?:COLUMN\s+)?${IDENT}\s+DROP\s+(?:NOT\s+NULL|DEFAULT|EXPRESSION(?:\s+IF\s+EXISTS)?|IDENTITY(?:\s+IF\s+EXISTS)?)$`,
  'i',
);
const DROP_CONSTRAINT = new RegExp(String.raw`^DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?${IDENT}(?:\s+RESTRICT)?$`, 'i');
const DROP_INDEX = /^DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?([\s\S]+?)(?:\s+RESTRICT)?$/i;
const ONE_IDENT = new RegExp(String.raw`^${IDENT}$`);

/**
 * What a statement that is about to run removes. `unknown` when it may remove something this file
 * cannot name exactly; the caller then stops skipping.
 */
export function parseRemoval(raw: string): Removal {
  const sql = raw.trim();
  // Code that runs SQL of its own (a DO block, dollar quoting, EXECUTE '...') may drop something
  // written inside a string: there the word anywhere counts.
  if (/^DO\b/i.test(sql) || /\$[A-Za-z_0-9]*\$/.test(sql) || /\bEXECUTE\b/i.test(sql)) {
    return DROP_OR_RENAME.test(sql) ? { kind: 'unknown' } : { kind: 'none' };
  }
  if (!mentionsDropOrRename(sql)) return { kind: 'none' };
  const { parts, unsafe } = scan(sql);
  if (unsafe) return { kind: 'unknown' };

  const idx = DROP_INDEX.exec(sql.replace(/;\s*$/, ''));
  if (idx) {
    const relations: string[] = [];
    for (const p of scan(idx[1]).parts) {
      const m = ONE_IDENT.exec(p);
      const name = m && identOf(m[1], m[2]);
      if (!name) return { kind: 'unknown' };
      relations.push(name);
    }
    return { kind: 'forget', relations, constraints: [] };
  }

  const m = ALTER_TABLE.exec(sql);
  if (!m) return { kind: 'unknown' };
  const table = identOf(m[1], m[2]);
  if (!table) return { kind: 'unknown' };
  const clauses = [scan(m[3]).parts[0], ...parts.slice(1)];
  const relations: string[] = [];
  const constraints: Array<{ table: string; name: string }> = [];
  for (const clause of clauses) {
    if (!mentionsDropOrRename(clause)) continue;
    if (HARMLESS_DROP.test(clause)) continue;
    const c = DROP_CONSTRAINT.exec(clause);
    const name = c && identOf(c[1], c[2]);
    if (!name) return { kind: 'unknown' };
    constraints.push({ table, name });
    relations.push(name); // a UNIQUE / PRIMARY KEY constraint takes its index with it
  }
  return relations.length ? { kind: 'forget', relations, constraints } : { kind: 'none' };
}

// ---- the catalog, and the decision -------------------------------------------------------------

const key = (...parts: string[]) => parts.join('\u0001');

export class AppliedSkipper {
  private readonly relations = new Set<string>();
  private readonly columns = new Set<string>();
  private readonly constraints = new Set<string>();
  private readonly enumValues = new Set<string>();
  /** Set once a statement removed something this file cannot name. From then on, everything runs. */
  stoppedBy: string | null = null;
  seen = 0;
  skipped = 0;

  constructor(rows: CatalogRow[]) {
    for (const r of rows) {
      if (r.kind === 'r') this.relations.add(r.a);
      else if (r.kind === 'c' && r.b != null) this.columns.add(key(r.a, r.b));
      else if (r.kind === 'k' && r.b != null) this.constraints.add(key(r.a, r.b));
      else if (r.kind === 'e' && r.b != null) this.enumValues.add(key(r.a, r.b));
    }
  }

  /** True when the database already has what this statement would create. */
  has(target: CreateTarget): boolean {
    switch (target.kind) {
      case 'relation':
        return this.relations.has(target.name) && (target.on === undefined || this.relations.has(target.on));
      case 'columns':
        return this.relations.has(target.table) && target.columns.every((c) => this.columns.has(key(target.table, c)));
      case 'constraint':
        return this.constraints.has(key(target.table, target.name));
      case 'enum':
        return this.enumValues.has(key(target.type, target.value));
    }
  }

  /**
   * Decide one statement. True: skip it. False: run it. Before saying "run", note anything it removes.
   */
  decide(sql: unknown, values: unknown[]): boolean {
    this.seen++;
    if (typeof sql !== 'string') return false;
    if (!this.stoppedBy && values.length === 0) {
      const target = parseCreateIfMissing(sql);
      if (target && this.has(target)) {
        this.skipped++;
        return true;
      }
    }
    if (!this.stoppedBy) {
      const removal = parseRemoval(sql);
      if (removal.kind === 'unknown') this.stoppedBy = sql.replace(/\s+/g, ' ').trim().slice(0, 120);
      else if (removal.kind === 'forget') {
        for (const r of removal.relations) this.relations.delete(r);
        for (const c of removal.constraints) this.constraints.delete(key(c.table, c.name));
      }
    }
    return false;
  }

  summary(): string {
    const stop = this.stoppedBy ? ` Skipping stopped at a statement that removes something: ${this.stoppedBy}` : '';
    return `Start-up steps: ${this.skipped} of ${this.seen} statements skipped because the database already has them.${stop}`;
  }
}

interface RawClient {
  $queryRawUnsafe<T = unknown>(sql: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number>;
}

/** Read the catalog. Null when switched off or when it cannot be read; then every statement runs. */
export async function loadSkipper(
  db: RawClient,
  logger: { warn: (m: string) => void },
  env: NodeJS.ProcessEnv = process.env,
): Promise<AppliedSkipper | null> {
  if (!startupSkipEnabled(env)) return null;
  try {
    const rows = await db.$queryRawUnsafe<CatalogRow[]>(CATALOG_SQL);
    return new AppliedSkipper(Array.isArray(rows) ? rows : []);
  } catch (e) {
    logger.warn(`Start-up steps: could not read the catalog, so every statement runs: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    return null;
  }
}

/**
 * The client the start-up steps run against: the same client, except that `$executeRawUnsafe` asks the
 * skipper first.
 *
 * - Methods of the service itself (ensureX, seedY...) come back unbound, so `this` inside them is this
 *   wrapper and their statements pass through it too.
 * - Prisma's own `$` methods are bound to the real client.
 * - A statement that runs gets the real client's own promise back, untouched. `$transaction([...])`
 *   needs those lazy Prisma promises; a plain promise would make it refuse.
 * - Nothing on the real client is changed. Requests served while the steps run do not see this.
 * - With no skipper (switched off, or the catalog could not be read) it skips nothing.
 */
export function skippingClient<T extends object>(db: T, skipper: AppliedSkipper | null): T {
  const real = db as unknown as Record<string | symbol, unknown>;
  const client = new Proxy(db, {
    get(target, prop) {
      const value = real[prop];
      if (prop === '$executeRawUnsafe' && skipper && typeof value === 'function') {
        return (sql: string, ...values: unknown[]) =>
          skipper.decide(sql, values) ? Promise.resolve(0) : (value as (...a: unknown[]) => unknown).call(target, sql, ...values);
      }
      if (typeof value === 'function' && typeof prop === 'string' && prop.startsWith('$')) {
        return (value as (...a: unknown[]) => unknown).bind(target);
      }
      return value;
    },
    set(_target, prop, value) {
      real[prop] = value;
      return true;
    },
  });
  throughSkipper.add(client);
  return client;
}

const throughSkipper = new WeakSet<object>();

/** True for a client made by skippingClient(). applyPendingMigrations() uses it to make one once. */
export function isSkippingClient(db: object): boolean {
  return throughSkipper.has(db);
}

/**
 * A very small Prisma in memory, for specs that must see what several writes add up to ("a second save
 * moves it", "two taps make one"). A mock that answers each call cannot show that.
 *
 * It knows the filters those specs use and throws on one it does not know, so a query it cannot really
 * answer is a failing test and not a green one.
 */
export type Row = Record<string, any>;
type Relation = (row: Row, tables: Record<string, Row[]>) => Row;

const isPlain = (v: unknown): v is Row => !!v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v);
const num = (v: unknown) => (v instanceof Date ? v.getTime() : (v as number));
const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? num(a ?? NaN) === num(b ?? NaN) : (a ?? null) === (b ?? null));

const OPS: Record<string, (v: any, c: any) => boolean> = {
  in: (v, c) => c.some((x: unknown) => same(v, x)),
  notIn: (v, c) => !c.some((x: unknown) => same(v, x)),
  not: (v, c) => (isPlain(c) ? !test(v, c) : !same(v, c)),
  lte: (v, c) => v != null && num(v) <= num(c),
  lt: (v, c) => v != null && num(v) < num(c),
  gte: (v, c) => v != null && num(v) >= num(c),
  gt: (v, c) => v != null && num(v) > num(c),
  has: (v, c) => Array.isArray(v) && v.includes(c),
  hasSome: (v, c) => Array.isArray(v) && v.some((x) => c.includes(x)),
  some: (v, c) => Array.isArray(v) && v.some((x) => matches(x, c)),
  is: (v, c) => (c === null ? v == null : v != null && matches(v, c)),
};

function test(value: unknown, cond: unknown): boolean {
  if (!isPlain(cond)) return same(value, cond);
  const keys = Object.keys(cond);
  if (keys.every((k) => k in OPS)) return keys.every((k) => cond[k] === undefined || OPS[k](value, cond[k]));
  if (isPlain(value)) return matches(value, cond);
  if (value == null) return false; // a filter on a relation that is not there
  throw new Error(`memory-db: unknown filter ${JSON.stringify(cond)}`);
}

export function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, c]) => {
    if (c === undefined) return true;
    if (k === 'OR') return (c as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return ([] as Row[]).concat(c).every((w) => matches(row, w));
    if (k === 'NOT') return !([] as Row[]).concat(c).some((w) => matches(row, w));
    // a compound unique key: { originType_originId: { originType, originId } }
    if (!(k in row) && k.includes('_') && isPlain(c)) return matches(row, c);
    return test(row[k], c);
  });
}

export interface MemoryDb {
  tables: Record<string, Row[]>;
  [model: string]: any;
}

/**
 * `unique` names the columns that may not repeat (for createMany skipDuplicates). `$transaction` runs one
 * at a time: that is what the row lock does for two saves of the same record.
 */
export function memoryDb(tables: Record<string, Row[]>, opts: { relations?: Record<string, Relation>; unique?: Record<string, string[]>; defaults?: Record<string, () => Row> } = {}): MemoryDb {
  let next = 1;
  let clock = Date.parse('2026-12-08T03:00:00Z');
  const full = (model: string, row: Row) => ({ ...row, ...(opts.relations?.[model]?.(row, tables) ?? {}) });
  const sorted = (rows: Row[], orderBy: any) => {
    const rules = ([] as Row[]).concat(orderBy ?? []);
    return [...rows].sort((a, b) => {
      for (const r of rules) {
        const [k, dir] = Object.entries(r)[0] as [string, string];
        const d = num(a[k] ?? 0) < num(b[k] ?? 0) ? -1 : num(a[k] ?? 0) > num(b[k] ?? 0) ? 1 : 0;
        if (d) return dir === 'desc' ? -d : d;
      }
      return 0;
    });
  };
  const model = (name: string) => {
    const rows = () => (tables[name] ??= []);
    const add = (data: Row) => {
      const at = new Date((clock += 1000));
      const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
      const row: Row = { id: `${name}-${next++}`, createdAt: at, ...(opts.defaults?.[name]?.() ?? {}), ...clean };
      rows().push(row);
      return row;
    };
    const find = (a: Row = {}) => {
      const seen = new Set<string>();
      const once = (r: Row) => { const k = a.distinct.map((c: string) => r[c]).join('|'); return seen.has(k) ? false : !!seen.add(k); };
      const all = sorted(rows().map((r) => full(name, r)).filter((r) => matches(r, a.where)), a.orderBy);
      const hit = a.distinct ? all.filter(once) : all;
      return hit.slice(a.skip ?? 0, a.take ? (a.skip ?? 0) + a.take : undefined);
    };
    const change = (where: Row, data: Row) => {
      const ids = new Set(rows().filter((r) => matches(full(name, r), where)).map((r) => r.id));
      for (const r of rows()) {
        if (ids.has(r.id)) for (const [k, v] of Object.entries(data)) if (v !== undefined) r[k] = isPlain(v) && 'increment' in v ? (r[k] ?? 0) + v.increment : v;
      }
      return rows().filter((r) => ids.has(r.id));
    };
    const api: Row = {
      findMany: async (a?: Row) => find(a),
      findFirst: async (a?: Row) => find(a)[0] ?? null,
      findUnique: async (a: Row) => find(a)[0] ?? null,
      count: async (a?: Row) => find(a).length,
      create: async ({ data }: Row) => full(name, add(data)),
      createMany: async ({ data, skipDuplicates }: Row) => {
        const key = opts.unique?.[name];
        let count = 0;
        for (const d of data as Row[]) {
          if (skipDuplicates && key && rows().some((r) => key.every((k) => r[k] === d[k]))) continue;
          add(d);
          count++;
        }
        return { count };
      },
      update: async ({ where, data }: Row) => {
        const [row] = change(where, data);
        if (!row) throw new Error(`memory-db: ${name}.update found no row for ${JSON.stringify(where)}`);
        return full(name, row);
      },
      updateMany: async ({ where, data }: Row) => ({ count: change(where, data).length }),
      deleteMany: async ({ where }: Row = {}) => {
        const gone = new Set(find({ where }).map((r) => r.id));
        tables[name] = rows().filter((r) => !gone.has(r.id));
        return { count: gone.size };
      },
      upsert: async ({ where, create, update }: Row) => {
        const [row] = change(where, update);
        return full(name, row ?? add(create));
      },
    };
    return api;
  };
  const models: Record<string, Row> = {};
  let queue: Promise<unknown> = Promise.resolve();
  const db: any = new Proxy({ tables } as Row, {
    get(target, key: string) {
      if (key === 'tables') return tables;
      if (key === '$transaction') {
        return (work: any) => {
          if (Array.isArray(work)) return Promise.all(work);
          const run = queue.then(() => work(db));
          queue = run.catch(() => undefined);
          return run;
        };
      }
      if (typeof key !== 'string' || key === 'then') return undefined;
      return target[key] ?? (models[key] ??= model(key));
    },
  });
  return db as MemoryDb;
}

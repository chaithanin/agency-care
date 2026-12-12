/**
 * Just enough of Prisma's `where` to run the real filters of a service against rows in memory, so a
 * test says what is FOUND and not which query was written. An operator it does not know throws: a
 * filter read as "everything" would make every test about hiding pass.
 */
export type Row = Record<string, any>;

const time = (v: unknown) => (v instanceof Date ? v.getTime() : v ?? null);
const OPS = new Set(['in', 'notIn', 'has', 'hasSome', 'lt', 'lte', 'gt', 'gte', 'not', 'contains', 'mode', 'equals', 'some', 'none', 'is']);

function holds(value: any, c: any): boolean {
  if (c === undefined) return true;
  if (c === null || typeof c !== 'object' || c instanceof Date) return time(value) === time(c);
  const keys = Object.keys(c);
  // a relation: { agency: { name: ... } }
  if (keys.some((k) => !OPS.has(k))) return !!value && matches(value, c);
  return keys.every((op) => {
    const x = c[op];
    switch (op) {
      case 'mode': return true;
      case 'is': return !!value && matches(value, x);
      case 'some': return (value ?? []).some((v: Row) => matches(v, x));
      case 'none': return !(value ?? []).some((v: Row) => matches(v, x));
      case 'equals': return time(value) === time(x);
      // SQL: a comparison with an empty column is never true
      case 'in': return value != null && x.includes(value);
      case 'notIn': return value != null && !x.includes(value);
      case 'not': return x === null ? value != null : value != null && time(value) !== time(x);
      case 'has': return (value ?? []).includes(x);
      case 'hasSome': return x.some((e: unknown) => (value ?? []).includes(e));
      case 'contains': return value != null && String(value).toLowerCase().includes(String(x).toLowerCase());
      case 'lt': return value != null && (time(value) as number) < (time(x) as number);
      case 'lte': return value != null && (time(value) as number) <= (time(x) as number);
      case 'gt': return value != null && (time(value) as number) > (time(x) as number);
      case 'gte': return value != null && (time(value) as number) >= (time(x) as number);
      default: throw new Error(`no rule for ${op}`);
    }
  });
}

export const matches = (row: Row, where: Row | undefined): boolean => Object.entries(where ?? {}).every(([k, v]) => {
  if (k === 'OR') return v.some((w: Row) => matches(row, w));
  if (k === 'AND') return (Array.isArray(v) ? v : [v]).every((w: Row) => matches(row, w));
  return holds(row[k], v);
});

/** A table with the reads these services make. `asked` keeps every `where` it was given. */
export function table(rows: Row[]) {
  const asked: Row[] = [];
  const read = (a: Row = {}) => { asked.push(a.where); return rows.filter((r) => matches(r, a.where)); };
  return {
    asked,
    findMany: async (a: Row = {}) => {
      const order: [string, string][] = [a.orderBy ?? []].flat().map((o: Row) => Object.entries(o)[0] as [string, string]);
      let out = [...read(a)];
      out.sort((x, y) => {
        for (const [k, way] of order) {
          const [p, q] = [time(x[k]) as any, time(y[k]) as any];
          if (p !== q) return (p === null ? 1 : q === null ? -1 : p < q ? -1 : 1) * (way === 'desc' ? -1 : 1);
        }
        return 0;
      });
      if (a.distinct) { const seen = new Set(); out = out.filter((r) => { const k = JSON.stringify(a.distinct.map((d: string) => r[d])); return seen.has(k) ? false : !!seen.add(k); }); }
      return out.slice(a.skip ?? 0, a.take ? (a.skip ?? 0) + a.take : undefined);
    },
    findFirst: async (a: Row = {}) => read(a)[0] ?? null,
    count: async (a: Row = {}) => read(a).length,
  };
}

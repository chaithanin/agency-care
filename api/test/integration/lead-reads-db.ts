/** `meta_lead_pages` and `meta_lead_forms` in memory: only the calls and filters the Lead Ads read uses. */
const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? null) === (b ?? null));
const matches = (row: any, where: any = {}) => Object.entries(where).every(([k, want]: [string, any]) => {
  if (want && typeof want === 'object' && !(want instanceof Date)) {
    if ('in' in want) return want.in.includes(row[k]);
    if ('gt' in want) return row[k] != null && row[k] > want.gt;
    throw new Error(`filter not known to this fake: ${JSON.stringify(want)}`);
  }
  return same(row[k], want);
});

function table(key: string, blank: () => Record<string, unknown>) {
  const rows: any[] = [];
  const copy = (r: any) => (r ? { ...r } : r); // like the database: a row handed out does not change later
  const one = (where: any) => { const r = rows.find((x) => matches(x, where)); if (!r) throw new Error(`no row ${JSON.stringify(where)}`); return r; };
  return {
    rows,
    api: {
      findMany: async ({ where }: any = {}) => rows.filter((r) => matches(r, where)).map(copy),
      update: async ({ where, data }: any) => copy(Object.assign(one(where), data)),
      updateMany: async ({ where, data }: any) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
      upsert: async ({ where, create, update }: any) => {
        const r = rows.find((x) => matches(x, where));
        if (r) return copy(Object.assign(r, update));
        rows.push({ ...blank(), ...create });
        return copy(rows[rows.length - 1]);
      },
      createMany: async ({ data }: any) => { for (const d of data) if (!rows.some((r) => r[key] === d[key])) rows.push({ ...blank(), ...d }); return { count: data.length }; },
    },
  };
}

export function leadReadTables() {
  const pages = table('pageId', () => ({ listedAt: null, refusals: 0, retryAt: null, error: null, createdAt: new Date() }));
  const forms = table('formId', () => ({
    name: null, status: null, listed: true, metaCreatedAt: null, leadsCount: null, leadsCountRead: null, lastLeadAt: null,
    readThrough: null, readAt: null, failedAt: null, error: null, firstSeenAt: new Date(),
  }));
  return { pages: pages.rows, forms: forms.rows, prisma: { metaLeadPage: pages.api, metaLeadForm: forms.api } };
}

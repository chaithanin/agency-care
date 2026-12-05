import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday } from '../common/day-range';
import { AgencyLink, RegisterAgency, displayAgentName, linkerFor, nameKey } from '../agency-sales/agency-sales.rules';
import {
  CommissionFileError, FIELDS, FIELD_LABEL, Mapping, ParsedCommission, parseCommissionFile, totalMismatch,
} from './mango-commission.parse';

/**
 * Mango commission - imported from the report Mango exports, shown per agency and day by day
 * (owner, 2026-12-05).
 *
 * Import: the file is read and shown first (`preview`), with the columns picked and what it would
 * replace; nothing is written until `upload`. Importing a report that covers days already imported
 * replaces those days - the earlier lines stay in the table, marked with the import that replaced
 * them, so removing that import brings them back. Only the most recent import can be removed,
 * which keeps that simple: an undo, not a puzzle.
 *
 * Which agency a line belongs to is decided when it is READ, by the same link Agency Sales uses
 * (a manager's hand-made link by Mango agent code, else an unambiguous name match). So a link made
 * later counts the lines already imported.
 *
 * Managers and admins only, like Agency Sales: the lines carry customer names and amounts.
 */

export const MANGO_COMMISSION_ENTITY = 'mango_commission_import';
export const MANGO_COMMISSION_DEFINITION =
  'Commission as Mango reports it, imported from the commission report exported from Mango. '
  + 'Each line is dated by the date column chosen at import. Importing days already imported replaces them, so no day is counted twice. '
  + 'Lines are credited to an agency by the Mango agent link used on Agency Sales.';

export type Upload = { buffer?: Buffer; originalname?: string };
const baht = (satang: number) => Math.round(satang) / 100;
const toSatang = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Math.round(Number(d) * 100));
const day = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** The key a Mango agent is grouped by: its code, else its name. */
export function agentKey(code: string | null, name: string | null): string {
  if (code) return `code:${code}`;
  const n = nameKey(name);
  return n ? `name:${n}` : '';
}

/** The columns chosen on the page, as sent: only known fields, only text. */
export function readMapping(raw: unknown): Mapping | undefined {
  if (raw == null || raw === '') return undefined;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { throw new BadRequestException('The chosen columns could not be read.'); }
  }
  if (!obj || typeof obj !== 'object') return undefined;
  const out: Mapping = {};
  for (const f of FIELDS) {
    const v = (obj as Record<string, unknown>)[f];
    if (typeof v === 'string' && v.trim()) out[f] = v.trim().slice(0, 200);
  }
  return Object.keys(out).length ? out : undefined;
}

@Injectable()
export class MangoCommissionService {
  constructor(private prisma: PrismaService, @Optional() private audit?: AuditService) {}

  private async read(file: Upload | undefined, mappingRaw: unknown): Promise<ParsedCommission & { problem: string | null }> {
    if (!file?.buffer?.length) throw new BadRequestException('Choose the commission report exported from Mango.');
    try {
      return await parseCommissionFile(file.buffer, readMapping(mappingRaw) ?? (await this.lastMapping()) ?? undefined);
    } catch (e) {
      if (e instanceof CommissionFileError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** The columns the last import used - offered for the next file. */
  async lastMapping(): Promise<Mapping | null> {
    const last = await this.prisma.mangoCommissionImport.findFirst({ orderBy: { createdAt: 'desc' }, select: { mapping: true } });
    return (last?.mapping as Mapping | undefined) ?? null;
  }

  /** The register, with the links managers made by hand on Agency Sales. */
  private async linker() {
    const [register, links] = await Promise.all([
      this.prisma.agency.findMany({ select: { id: true, code: true, name: true } }),
      this.prisma.agencySaleLink.findMany(),
    ]);
    const byId = new Map(register.map((a) => [a.id, a]));
    const manual = new Map<string, RegisterAgency>();
    for (const l of links) {
      const a = byId.get(l.agencyId);
      if (a) manual.set(l.agentCode, a);
    }
    return linkerFor(register, manual);
  }

  /** Lines counted now in a day range (both ends included). */
  private async currentIn(from: string, to: string) {
    const agg = await this.prisma.mangoCommission.aggregate({
      where: { replacedByImportId: null, date: { gte: asDate(from), lte: asDate(to) } },
      _count: { _all: true }, _sum: { amount: true },
    });
    return { rows: agg._count._all, total: baht(toSatang(agg._sum.amount)) };
  }

  private why(p: ParsedCommission & { problem: string | null }): string | null {
    if (p.problem) return p.problem;
    if (!p.rows.length) {
      return p.skipped.length
        ? `No line could be read: ${p.skipped.slice(0, 3).map((s) => `line ${s.line}, ${s.why}`).join('; ')}.`
        : 'No commission lines found: no row has an amount in the chosen column.';
    }
    return totalMismatch(p);
  }

  // ─── import ─────────────────────────────────────────────────────────────────

  /** Reads the file and says what importing it would do. Writes nothing. */
  async preview(file: Upload | undefined, mappingRaw: unknown) {
    const p = await this.read(file, mappingRaw);
    const base = {
      fileName: (file?.originalname ?? '').slice(0, 200),
      headers: p.headers,
      mapping: p.mapping,
      fields: FIELDS.map((f) => ({ key: f, label: FIELD_LABEL[f], required: f === 'date' || f === 'amount' })),
    };
    const problem = this.why(p);
    const skipped = {
      count: p.skipped.length,
      total: baht(p.skipped.reduce((s, x) => s + (x.amountSatang ?? 0), 0)),
      lines: p.skipped.slice(0, 50).map((s) => ({ ...s, amount: s.amountSatang == null ? null : baht(s.amountSatang) })),
    };
    if (problem && !p.rows.length) return { ...base, ready: false, problem, skipped };

    const link = await this.linker();
    const agents = new Map<string, { agentCode: string | null; agentName: string | null; lines: number; satang: number; link: AgencyLink | null }>();
    const days = new Map<string, { lines: number; satang: number }>();
    for (const r of p.rows) {
      const k = agentKey(r.agentCode, r.agentName);
      const a = agents.get(k) ?? { agentCode: r.agentCode, agentName: r.agentName, lines: 0, satang: 0, link: k ? link(r.agentName, r.agentCode) : null };
      a.lines += 1; a.satang += r.amountSatang;
      agents.set(k, a);
      const d = days.get(r.date) ?? { lines: 0, satang: 0 };
      d.lines += 1; d.satang += r.amountSatang;
      days.set(r.date, d);
    }
    return {
      ...base,
      ready: !problem,
      problem,
      from: p.from, to: p.to,
      lines: p.rows.length,
      total: baht(p.totalSatang),
      fileTotal: p.fileTotalSatang == null ? null : baht(p.fileTotalSatang),
      skipped,
      replaces: p.from && p.to ? await this.currentIn(p.from, p.to) : { rows: 0, total: 0 },
      days: [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, d]) => ({ date, lines: d.lines, total: baht(d.satang) })),
      agents: [...agents.values()].sort((a, b) => b.satang - a.satang).map((a) => ({
        agentCode: a.agentCode, name: displayAgentName(a.agentName) || a.agentCode || 'No agent in Mango',
        lines: a.lines, total: baht(a.satang), link: a.link,
      })),
      sample: p.rows.slice(0, 15).map((r) => ({ ...r, amount: baht(r.amountSatang) })),
    };
  }

  /** Imports the file: its days replace what was imported for them before. */
  async upload(file: Upload | undefined, mappingRaw: unknown, user: RequestUser) {
    const p = await this.read(file, mappingRaw);
    const problem = this.why(p);
    if (problem) throw new BadRequestException(problem);
    const from = p.from as string;
    const to = p.to as string;
    const fileName = (file?.originalname ?? 'mango-commission.xls').slice(0, 200);
    const replaced = await this.currentIn(from, to);
    const created = await this.prisma.$transaction(async (tx) => {
      const imp = await tx.mangoCommissionImport.create({
        data: {
          fileName, fromDate: asDate(from), toDate: asDate(to),
          rowCount: p.rows.length, total: new Prisma.Decimal(p.totalSatang).div(100),
          skippedCount: p.skipped.length,
          skippedTotal: new Prisma.Decimal(p.skipped.reduce((s, x) => s + (x.amountSatang ?? 0), 0)).div(100),
          replacedCount: replaced.rows, replacedTotal: new Prisma.Decimal(Math.round(replaced.total * 100)).div(100),
          mapping: p.mapping as Prisma.InputJsonValue,
          uploadedById: user.id, uploadedByName: user.name ?? null,
        },
      });
      await tx.mangoCommission.updateMany({
        where: { replacedByImportId: null, date: { gte: asDate(from), lte: asDate(to) } },
        data: { replacedByImportId: imp.id },
      });
      for (let i = 0; i < p.rows.length; i += 1000) {
        await tx.mangoCommission.createMany({
          data: p.rows.slice(i, i + 1000).map((r) => ({
            importId: imp.id, rowNo: r.line, date: asDate(r.date),
            agentCode: r.agentCode, agentName: r.agentName, project: r.project, unit: r.unit,
            customerName: r.customer, ref: r.ref, note: r.note,
            amount: new Prisma.Decimal(r.amountSatang).div(100),
          })),
        });
      }
      return imp;
    }, { timeout: 120_000 });
    void this.audit?.log(user.id, 'create', MANGO_COMMISSION_ENTITY, created.id, {
      name: fileName, from, to, lines: p.rows.length, total: baht(p.totalSatang), replaced: replaced.rows, skipped: p.skipped.length,
    })?.catch(() => {});
    return { id: created.id, from, to, lines: p.rows.length, total: baht(p.totalSatang), replaced, skipped: p.skipped.length };
  }

  /** Every import, newest first; the newest one can be removed. */
  async imports() {
    const rows = await this.prisma.mangoCommissionImport.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map((r, i) => ({
      id: r.id, fileName: r.fileName, from: day(r.fromDate), to: day(r.toDate),
      lines: r.rowCount, total: Number(r.total), skipped: r.skippedCount, skippedTotal: Number(r.skippedTotal),
      replaced: r.replacedCount, replacedTotal: Number(r.replacedTotal),
      uploadedBy: r.uploadedByName, uploadedById: r.uploadedById, at: r.createdAt, canRemove: i === 0,
    }));
  }

  /** Undo the most recent import: its lines go, the lines it replaced count again. */
  async removeImport(id: string, user?: RequestUser) {
    const latest = await this.prisma.mangoCommissionImport.findFirst({ orderBy: { createdAt: 'desc' }, select: { id: true, fileName: true } });
    if (!latest) throw new BadRequestException('There is no import to remove.');
    if (latest.id !== id) throw new BadRequestException('Only the most recent import can be removed. Remove the newer ones first.');
    await this.prisma.$transaction([
      this.prisma.mangoCommission.updateMany({ where: { replacedByImportId: id }, data: { replacedByImportId: null } }),
      this.prisma.mangoCommission.deleteMany({ where: { importId: id } }),
      this.prisma.mangoCommissionImport.delete({ where: { id } }),
    ]);
    if (user) void this.audit?.log(user.id, 'delete', MANGO_COMMISSION_ENTITY, id, { name: latest.fileName })?.catch(() => {});
    return { removed: true };
  }

  // ─── reading ────────────────────────────────────────────────────────────────

  /** Every Mango agent with lines counted now, and the agency it is (or why not). */
  private async agentLinks(where: Prisma.MangoCommissionWhereInput = {}) {
    const [groups, link] = await Promise.all([
      this.prisma.mangoCommission.groupBy({
        by: ['agentCode', 'agentName'], where: { replacedByImportId: null, ...where },
        _sum: { amount: true }, _count: { _all: true }, _max: { date: true },
      }),
      this.linker(),
    ]);
    return groups.map((g) => ({
      agentCode: g.agentCode, agentName: g.agentName,
      satang: toSatang(g._sum.amount), lines: g._count._all, last: g._max.date ? day(g._max.date) : null,
      link: g.agentCode || g.agentName ? link(g.agentName, g.agentCode) : null,
    }));
  }

  private range(q: { from?: string; to?: string }, defaultFrom?: string) {
    const today = bangkokToday();
    const to = isDay(q.to) ? (q.to as string) : today;
    const from = isDay(q.from) ? (q.from as string) : defaultFrom ?? `${today.slice(0, 7)}-01`;
    if (from > to) throw new BadRequestException('The start day is after the end day.');
    return { from, to };
  }

  /** Commission per agency: all imported, and this month. For the agency lists. */
  async byAgency() {
    const month = `${bangkokToday().slice(0, 7)}-01`;
    const [all, thisMonth, last] = await Promise.all([
      this.agentLinks(),
      this.agentLinks({ date: { gte: asDate(month) } }),
      this.prisma.mangoCommissionImport.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true, toDate: true } }),
    ]);
    const out: Record<string, { total: number; month: number; lines: number; lastDate: string | null }> = {};
    for (const a of all) {
      if (a.link?.status !== 'linked') continue;
      const o = out[a.link.agency.id] ?? { total: 0, month: 0, lines: 0, lastDate: null };
      o.total += a.satang; o.lines += a.lines;
      if (a.last && (!o.lastDate || a.last > o.lastDate)) o.lastDate = a.last;
      out[a.link.agency.id] = o;
    }
    for (const a of thisMonth) {
      if (a.link?.status !== 'linked' || !out[a.link.agency.id]) continue;
      out[a.link.agency.id].month += a.satang;
    }
    for (const o of Object.values(out)) { o.total = baht(o.total); o.month = baht(o.month); }
    return {
      definition: MANGO_COMMISSION_DEFINITION, month,
      importedAt: last?.createdAt ?? null, importedTo: last ? day(last.toDate) : null,
      agencies: out,
    };
  }

  /** Day by day across every agency, in a day range (default: this month so far). */
  async daily(q: { from?: string; to?: string }) {
    const { from, to } = this.range(q);
    const inRange: Prisma.MangoCommissionWhereInput = { date: { gte: asDate(from), lte: asDate(to) } };
    const [groups, agents, last] = await Promise.all([
      this.prisma.mangoCommission.groupBy({
        by: ['date', 'agentCode', 'agentName'], where: { replacedByImportId: null, ...inRange },
        _sum: { amount: true }, _count: { _all: true },
      }),
      this.agentLinks(inRange),
      this.prisma.mangoCommissionImport.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true, toDate: true } }),
    ]);
    const linkOf = new Map(agents.map((a) => [agentKey(a.agentCode, a.agentName), a.link]));
    const nameOf = (code: string | null, name: string | null) => displayAgentName(name) || code || 'No agent in Mango';

    type Line = { key: string; agencyId: string | null; name: string; code: string | null; satang: number; lines: number };
    const days = new Map<string, { satang: number; lines: number; by: Map<string, Line> }>();
    const totals = new Map<string, Line & { last: string; agents: Set<string> }>();
    let total = 0;
    let lines = 0;
    for (const g of groups) {
      const d = day(g.date);
      const satang = toSatang(g._sum.amount);
      const n = g._count._all;
      const l = linkOf.get(agentKey(g.agentCode, g.agentName)) ?? null;
      const linked = l?.status === 'linked' ? l.agency : null;
      const k = linked ? `agency:${linked.id}` : `agent:${agentKey(g.agentCode, g.agentName)}`;
      const name = linked ? linked.name : nameOf(g.agentCode, g.agentName);
      total += satang; lines += n;
      const dd = days.get(d) ?? { satang: 0, lines: 0, by: new Map() };
      dd.satang += satang; dd.lines += n;
      const bl = dd.by.get(k) ?? { key: k, agencyId: linked?.id ?? null, name, code: linked?.code ?? g.agentCode, satang: 0, lines: 0 };
      bl.satang += satang; bl.lines += n;
      dd.by.set(k, bl); days.set(d, dd);
      const t = totals.get(k) ?? { key: k, agencyId: linked?.id ?? null, name, code: linked?.code ?? g.agentCode, satang: 0, lines: 0, last: d, agents: new Set<string>() };
      t.satang += satang; t.lines += n;
      if (d > t.last) t.last = d;
      t.agents.add(nameOf(g.agentCode, g.agentName) + (g.agentCode ? ` (${g.agentCode})` : ''));
      totals.set(k, t);
    }
    const out = (l: Line) => ({ agencyId: l.agencyId, name: l.name, code: l.code, total: baht(l.satang), lines: l.lines });
    const all = [...totals.values()].sort((a, b) => b.satang - a.satang);
    return {
      definition: MANGO_COMMISSION_DEFINITION,
      from, to, total: baht(total), lines,
      importedAt: last?.createdAt ?? null, importedTo: last ? day(last.toDate) : null,
      days: [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, d]) => ({
        date, total: baht(d.satang), lines: d.lines,
        agencies: [...d.by.values()].sort((a, b) => b.satang - a.satang).map(out),
      })),
      agencies: all.filter((t) => t.agencyId).map((t) => ({ ...out(t), lastDate: t.last, agents: [...t.agents] })),
      notLinked: all.filter((t) => !t.agencyId).map((t) => {
        const a = agents.find((x) => `agent:${agentKey(x.agentCode, x.agentName)}` === t.key);
        return { ...out(t), lastDate: t.last, agentCode: a?.agentCode ?? null, why: a?.link?.status === 'ambiguous' ? `${a.link.count} agencies have this name` : a?.link ? 'No agency with this name' : 'No agent on these lines' };
      }),
    };
  }

  /** One agency's commission: day by day, month by month, and every line (default: all history). */
  async forAgency(agencyId: string, q: { from?: string; to?: string }) {
    const first = await this.prisma.mangoCommission.findFirst({ where: { replacedByImportId: null }, orderBy: { date: 'asc' }, select: { date: true } });
    const { from, to } = this.range(q, first ? day(first.date) : bangkokToday());
    const agents = (await this.agentLinks()).filter((a) => a.link?.status === 'linked' && a.link.agency.id === agencyId);
    const last = await this.prisma.mangoCommissionImport.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true, toDate: true } });
    const base = {
      definition: MANGO_COMMISSION_DEFINITION, from, to,
      importedAt: last?.createdAt ?? null, importedTo: last ? day(last.toDate) : null,
      agents: agents.map((a) => ({ agentCode: a.agentCode, name: displayAgentName(a.agentName) || a.agentCode, manual: a.link?.status === 'linked' && !!a.link.manual })),
    };
    if (!agents.length) return { ...base, total: 0, lines: 0, days: [], months: [], rows: [] };
    const rows = await this.prisma.mangoCommission.findMany({
      where: {
        replacedByImportId: null,
        date: { gte: asDate(from), lte: asDate(to) },
        OR: agents.map((a) => ({ agentCode: a.agentCode, agentName: a.agentName })),
      },
      orderBy: [{ date: 'desc' }, { rowNo: 'asc' }],
      take: 5000,
    });
    const days = new Map<string, { satang: number; lines: number }>();
    const months = new Map<string, number>();
    let total = 0;
    for (const r of rows) {
      const s = toSatang(r.amount);
      const d = day(r.date);
      total += s;
      const dd = days.get(d) ?? { satang: 0, lines: 0 };
      dd.satang += s; dd.lines += 1; days.set(d, dd);
      months.set(d.slice(0, 7), (months.get(d.slice(0, 7)) ?? 0) + s);
    }
    return {
      ...base,
      total: baht(total), lines: rows.length, capped: rows.length >= 5000,
      days: [...days.entries()].map(([date, d]) => ({ date, total: baht(d.satang), lines: d.lines })),
      months: [...months.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, s]) => ({ month, total: baht(s) })),
      rows: rows.map((r) => ({
        id: r.id, date: day(r.date), project: r.project, unit: r.unit, customer: r.customerName, ref: r.ref, note: r.note,
        agent: displayAgentName(r.agentName) || r.agentCode, amount: Number(r.amount),
      })),
    };
  }
}

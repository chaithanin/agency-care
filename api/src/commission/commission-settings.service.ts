import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-changes';
import { RequestUser } from '../common/current-user.decorator';
import {
  AGENCY_TYPE_LABEL, AgencyType, BUILT_IN_DEFAULTS, RateDefaults, canSetAgencyRate, canSetDefaultRates,
  effectiveAgencyRate, parseRate,
} from './agency-rate.rules';

/**
 * Commission PR 1 — the company's default rate per agency type, and what rate an agency's new deals
 * start from. The agency's own type/rate are saved through the normal agency form (AgencyService).
 */
/** History entity for the company-wide default commission rates (owner, 2026-12-01). */
export const COMMISSION_SETTING_ENTITY = 'commission_setting';

@Injectable()
export class CommissionSettingsService {
  constructor(
    private prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** The defaults in force. If the row cannot be read, the built-in 8% / 3% — never "no rate". */
  async defaults(): Promise<RateDefaults> {
    const row = await this.prisma.commissionSetting.findUnique({ where: { id: 'singleton' } }).catch(() => null);
    return row
      ? { companyDefaultPct: row.companyDefaultPct, freelanceDefaultPct: row.freelanceDefaultPct }
      : { ...BUILT_IN_DEFAULTS };
  }

  async get(user?: RequestUser) {
    const [row, d, history] = await Promise.all([
      this.prisma.commissionSetting.findUnique({ where: { id: 'singleton' } }).catch(() => null),
      this.defaults(),
      this.prisma.commissionRateChange.findMany({
        where: { scope: 'company_default' }, orderBy: { changedAt: 'desc' }, take: 20,
      }).catch(() => []),
    ]);
    return {
      ...d,
      updatedAt: row?.updatedAt ?? null,
      canEditDefaults: canSetDefaultRates(user?.role),
      canEditAgencyRates: canSetAgencyRate(user?.role),
      history,
    };
  }

  async update(user: RequestUser, body: { companyDefaultPct?: unknown; freelanceDefaultPct?: unknown }) {
    if (!canSetDefaultRates(user?.role)) {
      throw new ForbiddenException('Only an administrator can change the default commission rates.');
    }
    const before = await this.defaults();
    const next = { ...before };
    for (const [key, label] of [['companyDefaultPct', 'Company default rate'], ['freelanceDefaultPct', 'Freelance default rate']] as const) {
      if (body?.[key] === undefined) continue;
      const r = parseRate(body[key], label);
      if (r.error) throw new BadRequestException(r.error);
      if (r.value === null) throw new BadRequestException(`${label} cannot be blank.`);
      next[key] = r.value;
    }
    const changes = ([['companyDefaultPct', 'company_default_pct'], ['freelanceDefaultPct', 'freelance_default_pct']] as const)
      .filter(([k]) => before[k] !== next[k])
      .map(([k, field]) => ({
        scope: 'company_default', field, fromValue: String(before[k]), toValue: String(next[k]),
        changedById: user.id, changedByName: user.name ?? null,
      }));
    if (!changes.length) return this.get(user);
    await this.prisma.$transaction([
      this.prisma.commissionSetting.upsert({
        where: { id: 'singleton' },
        create: { id: 'singleton', ...next, updatedById: user.id },
        update: { ...next, updatedById: user.id },
      }),
      this.prisma.commissionRateChange.createMany({ data: changes }),
    ]);
    // The rate-change table keeps the detail; History gets one line for the running list.
    const keys = (['companyDefaultPct', 'freelanceDefaultPct'] as const).filter((k) => before[k] !== next[k]);
    recordAudit(this.audit, user.id, 'update', COMMISSION_SETTING_ENTITY, 'singleton', {
      changes: [...keys],
      before: Object.fromEntries(keys.map((k) => [k, before[k]])),
      after: { name: 'default commission rates', ...Object.fromEntries(keys.map((k) => [k, next[k]])) },
    });
    return this.get(user);
  }

  /**
   * The rate a deal with this agency is filled in with, right now. null when there is no agency, the
   * agency does not exist, or its type is not set yet (then the deal simply has no rate filled in).
   */
  async prefillForAgency(agencyId?: string | null): Promise<{ ratePct: number; source: 'contract' | 'default' | 'expired_default' } | null> {
    if (!agencyId) return null;
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: { agencyType: true, commissionRatePct: true, agreementExpiry: true },
    }).catch(() => null);
    if (!agency) return null;
    const e = effectiveAgencyRate(agency, await this.defaults());
    return e.ratePct == null || e.source === 'no_type' ? null : { ratePct: e.ratePct, source: e.source };
  }

  /** What a new deal with this agency would start from, and the agency's rate history. */
  async agencyRate(agencyId: string, user?: RequestUser) {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: { id: true, name: true, agencyType: true, commissionRatePct: true, agreementExpiry: true, agreementActive: true },
    });
    if (!agency) throw new NotFoundException('Agency not found');
    const [d, history] = await Promise.all([
      this.defaults(),
      this.prisma.commissionRateChange.findMany({
        where: { scope: 'agency', agencyId }, orderBy: { changedAt: 'desc' }, take: 50,
      }),
    ]);
    return {
      agencyId: agency.id,
      agencyType: agency.agencyType,
      agencyTypeLabel: agency.agencyType ? AGENCY_TYPE_LABEL[agency.agencyType as AgencyType] ?? agency.agencyType : null,
      defaults: d,
      effective: effectiveAgencyRate(agency, d),
      canEdit: canSetAgencyRate(user?.role),
      history,
    };
  }
}

import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { RequestUser } from '../common/current-user.decorator';
import {
  canManageRequestTypes, cleanTypeName, sameTypeName, sortTypes, typeNameProblem, typeView,
} from './agency-request-types.rules';

export const REQUEST_TYPE_ENTITY = 'agency_request_type';
const NOT_MANAGER = 'Only a manager can add or retire request types.';

/**
 * The request types managers add and retire (owner, 2026-12-15). The rules are in
 * agency-request-types.rules.ts; a request is given one on the help request form
 * (help-request.service.ts), and the Agency Requests list names it.
 */
@Injectable()
export class AgencyRequestTypesService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  /** Every type, in use first. Read by anybody signed in: the form offers the ones in use. */
  async list(user: RequestUser) {
    const rows = await this.prisma.agencyRequestType.findMany({ orderBy: { name: 'asc' } });
    return { types: sortTypes(rows).map(typeView), canManage: canManageRequestTypes(user) };
  }

  /** Add a type. A retired one of the same name comes back instead of a second row. */
  async add(user: RequestUser, body: { name?: unknown } | null | undefined) {
    if (!canManageRequestTypes(user)) throw new ForbiddenException(NOT_MANAGER);
    const name = cleanTypeName(body?.name);
    const problem = typeNameProblem(name);
    if (problem) throw new BadRequestException(problem);
    const same = (await this.prisma.agencyRequestType.findMany({ where: { name: { equals: name, mode: 'insensitive' } } }))
      .find((t) => sameTypeName(t.name, name));
    if (same && !same.retiredAt) throw new ConflictException(`"${same.name}" is already a request type.`);
    if (same) return this.setRetired(user, same.id, false);
    let row;
    try {
      row = await this.prisma.agencyRequestType.create({ data: { name, createdById: user.id } });
    } catch (e) {
      // two managers adding the same name at once: the unique name decides
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException(`"${name}" is already a request type.`);
      throw e;
    }
    auditQuietly(() => this.audit.log(user.id, 'create', REQUEST_TYPE_ENTITY, row.id, { title: row.name, after: { name: row.name } }));
    return typeView(row);
  }

  /** Retire a type (no longer offered) or bring it back. Asking for what it already is changes nothing. */
  async setRetired(user: RequestUser, id: string, retired: unknown) {
    if (!canManageRequestTypes(user)) throw new ForbiddenException(NOT_MANAGER);
    if (typeof retired !== 'boolean') throw new BadRequestException('Say whether the type is retired (true or false).');
    const row = await this.prisma.agencyRequestType.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Request type not found');
    if (!!row.retiredAt === retired) return typeView(row);
    const after = await this.prisma.agencyRequestType.update({
      where: { id },
      data: retired ? { retiredAt: new Date(), retiredById: user.id } : { retiredAt: null, retiredById: null },
    });
    auditQuietly(() => this.audit.log(user.id, retired ? 'update' : 'restore', REQUEST_TYPE_ENTITY, id, {
      title: after.name, note: retired ? 'retired the request type' : 'brought the request type back',
    }));
    return typeView(after);
  }
}

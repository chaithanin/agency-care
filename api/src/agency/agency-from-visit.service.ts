import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { isSellingPosition } from '../common/positions';
import { AssignmentService } from '../assignment/assignment.service';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { AgencyService } from './agency.service';
import { CreateAgencyDto } from './dto/agency.dto';
import {
  CERTIFICATE_DOC_KEY, alreadyListed, alreadyListedMessage, certificateProblem, phoneKey, readNewAgency,
} from './agency-from-visit.rules';

/** What the form is told back: the agency made, its agent for the visit, and anything that did not go in. */
export interface MadeAgency {
  id: string;
  name: string;
  code: string;
  agentId: string;
  agentName: string;
  /** Its main seller, or null when nobody could be made one. */
  seller: string | null;
  certificate: boolean;
  /** Each part that did not go in, in words; the agency itself was made. */
  notes: string[];
}

/**
 * Add information's "New Agency" makes the agency (agency-from-visit.rules.ts says why and how).
 *
 * Nothing here is new machinery. The agency is made by `AgencyService.create`, as the Add Agency form
 * makes one, with its code, History row, Booking sync and onboarding - only the full profile is left
 * to the onboarding. The agent is an agency staff row; the seller is given by `AssignmentService`, as
 * the Agencies page gives one; the certificate goes in the onboarding's "Company Registration / DBD",
 * stored privately, as an upload there would be. Each of those after the agency is made is reported
 * back when it does not go in, never thrown: the agency exists by then, and a failure would invite a
 * second one.
 */
@Injectable()
export class AgencyFromVisitService {
  private readonly logger = new Logger(AgencyFromVisitService.name);

  constructor(
    private prisma: PrismaService,
    private agencies: AgencyService,
    private assignment: AssignmentService,
    private onboarding: AgencyOnboardingService,
    private storage: StorageService,
  ) {}

  async create(user: RequestUser, body: unknown, file?: UploadFile & { size?: number }): Promise<MadeAgency> {
    const read = readNewAgency(body);
    if ('error' in read) throw new BadRequestException(read.error);
    const v = read.value;
    const badFile = certificateProblem(file);
    if (badFile) throw new BadRequestException(badFile);

    // One agency once: the same name, or the same phone, is the agency already on the list.
    const key = phoneKey(v.phone);
    const rows = await this.prisma.agency.findMany({
      where: { OR: [{ name: { equals: v.name, mode: 'insensitive' } }, ...(key ? [{ phone: { contains: key } }] : [])] },
      select: { id: true, name: true, phone: true },
      take: 20,
    });
    const hit = alreadyListed(v, rows);
    if (hit) throw new ConflictException({ code: 'AGENCY_EXISTS', message: alreadyListedMessage(hit) });

    // The seller: the visit's sales person, else whoever saves it - when that person sells.
    const sellerUserId = v.sellerUserId || user.id;
    const seller = await this.prisma.employee.findFirst({
      where: { userId: sellerUserId }, select: { id: true, name: true, position: true },
    });

    const agency = await this.agencies.create(
      { name: v.name, phone: v.phone, ...v.links, isNewAgency: true, pipelineStage: 'onboarding' } as CreateAgencyDto,
      user.id, user,
      // who brought it counts for their New Agency target (kpi.service.ts counts agencies by `addedById`)
      { profileLater: true, addedById: seller?.id ?? user.employeeId ?? null },
    );
    const notes: string[] = [];

    const agent = await this.prisma.agencyStaff.create({
      data: { agencyId: agency.id, name: v.agentName, phone: v.agentPhone, position: 'Agent' },
      select: { id: true, name: true },
    });

    let sellerName: string | null = null;
    if (seller && isSellingPosition(seller.position)) {
      try {
        await this.assignment.assign(agency.id, seller.id, user.id, 'main');
        sellerName = seller.name;
      } catch (e) {
        notes.push(`${seller.name} could not be made its seller (${(e as Error).message}). Give it a seller on the Agencies page.`);
      }
    } else {
      notes.push('It has no seller yet. Give it one on the Agencies page.');
    }
    // `create` opened its onboarding; with the seller on it now, its seat is theirs (idempotent).
    await this.onboarding.autoStart(agency.id, user.id).catch((e) =>
      this.logger.warn(`onboarding autoStart(${agency.id}) after Add information failed: ${(e as Error).message}`));

    let certificate = false;
    if (file) {
      try {
        const { path } = await this.storage.savePrivate(file, 'agency-onboarding');
        const actor = await this.onboarding.actorOf(user);
        await this.onboarding.recordUpload(actor, agency.id, CERTIFICATE_DOC_KEY, { path, name: file.originalname });
        certificate = true;
      } catch (e) {
        notes.push(`The company certificate was not saved (${(e as Error).message}). Add it in the agency's onboarding, under Company Registration / DBD.`);
      }
    }

    return { id: agency.id, name: agency.name, code: agency.code, agentId: agent.id, agentName: agent.name, seller: sellerName, certificate, notes };
  }
}

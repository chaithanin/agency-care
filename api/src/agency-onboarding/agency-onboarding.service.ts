import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, AuditActionType } from '../audit/audit.service';
import {
  AGREEMENT_STAGES, AgreementStage, BANK_ACCOUNT_TYPES, CHECKLIST_ITEMS, CHECKLIST_KEYS,
  DOC_KEYS, ONBOARDING_DOCS, ONBOARDING_PHASES, MandatorySummary, OnboardingStatus,
  buildMandatory, computeStatus, currentPhase,
} from './onboarding-catalogue';
import {
  OnboardingActor, assertCan, can, capabilities, resolveOnboardingRole,
} from './onboarding-permissions';

/** entity ที่ใช้ใน audit_logs — ตัวนับ Waiting Agency อ่านจากที่นี่ */
export const ONBOARDING_ENTITY = 'agency_onboarding';

/**
 * ชนิดเหตุการณ์ที่หน้า Audit Log แสดง — เก็บใน metadata.kind
 * AuditAction เป็น enum ของฐานข้อมูลที่ใช้ร่วมทั้งระบบ จึง map ลงค่าที่มีอยู่แล้ว
 * ไม่เพิ่มค่าใน enum (จะเป็นการแก้ของเดิม)
 */
export type EventKind = 'started' | 'uploaded' | 'verified' | 'rejected' | 'changed' | 'assigned' | 'completed';
const ACTION_OF: Record<EventKind, AuditActionType> = {
  started: 'create', uploaded: 'create', verified: 'approve',
  rejected: 'update', changed: 'update', assigned: 'assign', completed: 'approve',
};

/** เหตุการณ์ที่รีเซ็ตตัวนับ Waiting Agency — มีสองอย่างเท่านั้น */
const RESETS: EventKind[] = ['uploaded'];

interface ChecklistState { done: boolean; at?: string; by?: string }
type ChecklistMap = Record<string, ChecklistState>;

const str = (v: unknown) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());

@Injectable()
export class AgencyOnboardingService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // ── actor ────────────────────────────────────────────────────
  /**
   * สร้าง actor จาก user — ตัดสินจาก user.role (สิทธิ์ถาวร) ไม่ใช่ activeRole
   * ดูเหตุผลใน onboarding-permissions.ts
   */
  async actorOf(user: { id: string; role?: string; employeeId?: string }): Promise<OnboardingActor> {
    const emp = user.employeeId
      ? await this.prisma.employee.findUnique({ where: { id: user.employeeId }, select: { position: true } }).catch(() => null)
      : null;
    return {
      userId: user.id,
      employeeId: user.employeeId ?? null,
      role: resolveOnboardingRole(user.role, emp?.position),
    };
  }

  // ── audit ────────────────────────────────────────────────────
  private async logEvent(
    actor: OnboardingActor, agencyId: string, kind: EventKind,
    field: string, before: unknown, after: unknown,
  ) {
    await this.audit.log(actor.userId, ACTION_OF[kind], ONBOARDING_ENTITY, agencyId, {
      kind, field,
      before: before === undefined ? null : before,
      after: after === undefined ? null : after,
      role: actor.role,
      // ตัวนับ Waiting Agency หาแถวนี้ — เห็นชัดใน log ว่าเหตุการณ์ไหนนับเป็นความคืบหน้า
      resets: RESETS.includes(kind),
    });
  }

  /** ติ๊ก/ปลดติ๊ก checklist ก็รีเซ็ตตัวนับ — แยกออกมาเพราะ kind เป็น 'changed' */
  private async logChecklistEvent(actor: OnboardingActor, agencyId: string, label: string, done: boolean) {
    await this.audit.log(actor.userId, 'update', ONBOARDING_ENTITY, agencyId, {
      kind: 'changed', field: `Checklist · ${label}`,
      before: done ? 'Not done' : 'Done', after: done ? 'Done' : 'Not done',
      role: actor.role, resets: true,
    });
  }

  /** เวลาเหตุการณ์ล่าสุดที่รีเซ็ตตัวนับ — อ่านจาก audit log ไม่เก็บฟิลด์เวลาในตาราง onboarding */
  private async lastProgressAt(agencyIds: string[]): Promise<Map<string, Date>> {
    if (!agencyIds.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ entity_id: string; last_at: Date }[]>`
      SELECT "entity_id", MAX("created_at") AS last_at
        FROM "audit_logs"
       WHERE "entity" = ${ONBOARDING_ENTITY}
         AND "entity_id" = ANY(${agencyIds})
         AND "metadata"->>'resets' = 'true'
       GROUP BY "entity_id"`.catch(() => []);
    return new Map(rows.map((r) => [r.entity_id, r.last_at]));
  }

  // ── loading ──────────────────────────────────────────────────
  private async loadAgency(agencyId: string) {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: {
        id: true, code: true, name: true, phone: true, email: true, ownerName: true,
        website: true, taxId: true, whatsapp: true, lineId: true, lineOa: true,
        communicationPreference: true, status: true, isNewAgency: true,
        lastSaleDate: true, lastUnitsSold: true, totalUnitsSold: true, sellsOurProjects: true,
        officeType: true, province: true, zone: true, address: true, latitude: true, longitude: true,
        locationLink: true, photos: true, numSalesAgents: true, existingRelationship: true,
        facebook: true, instagram: true, tiktok: true, linkedin: true, otherSocial: true, youtube: true,
      },
    });
    if (!agency) throw new NotFoundException('Agency not found');
    return agency;
  }

  private async loadParts(agencyId: string) {
    const [row, docs, bank, agreement] = await Promise.all([
      this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } }),
      this.prisma.agencyOnboardingDocument.findMany({ where: { agencyId } }),
      this.prisma.agencyOnboardingBank.findUnique({ where: { agencyId } }),
      this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } }),
    ]);
    return { row, docs, bank, agreement };
  }

  private checklistOf(row: { checklist: Prisma.JsonValue } | null): ChecklistMap {
    return ((row?.checklist ?? {}) as unknown as ChecklistMap) || {};
  }

  private summaryOf(
    agency: Awaited<ReturnType<AgencyOnboardingService['loadAgency']>>,
    docs: { docKey: string; status: string }[],
    bank: { accountType: string | null; accountNumber: string | null } | null,
    checklist: ChecklistMap,
  ): MandatorySummary {
    const docStatus: Record<string, string> = {};
    for (const d of docs) docStatus[d.docKey] = d.status;
    const done: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(checklist)) done[k] = !!v?.done;
    return buildMandatory({ agency, docStatus, bank, checklist: done });
  }

  /** สร้างแถว onboarding ถ้ายังไม่มี — เรียกก่อนทุกการเขียน */
  private async ensureRow(agencyId: string, actor: OnboardingActor) {
    const existing = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    if (existing) return existing;
    await this.loadAgency(agencyId); // ยืนยันว่า agency มีจริง
    const created = await this.prisma.agencyOnboardingPhase.create({
      data: { agencyId, createdById: actor.userId },
    });
    await this.logEvent(actor, agencyId, 'started', 'Onboarding', null, 'New');
    return created;
  }

  // ── dashboard ────────────────────────────────────────────────
  async list(
    actor: OnboardingActor,
    opts: { status?: string; sellerId?: string; phase?: string; q?: string } = {},
  ) {
    const rows = await this.prisma.agencyOnboardingPhase.findMany({ orderBy: { updatedAt: 'desc' } });
    const agencyIds = rows.map((r) => r.agencyId);
    const empIds = rows.map((r) => r.employeeId).filter(Boolean) as string[];

    const [agencies, emps, docs, banks, lastMap] = await Promise.all([
      this.prisma.agency.findMany({
        where: { id: { in: agencyIds } },
        select: {
          id: true, code: true, name: true, phone: true, email: true, ownerName: true,
          isNewAgency: true, lastSaleDate: true, lastUnitsSold: true, totalUnitsSold: true,
          officeType: true, province: true, zone: true, address: true, latitude: true, longitude: true,
          photos: true, numSalesAgents: true, existingRelationship: true,
          facebook: true, instagram: true, tiktok: true, linkedin: true, otherSocial: true,
        },
      }),
      this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }),
      this.prisma.agencyOnboardingDocument.findMany({
        where: { agencyId: { in: agencyIds } }, select: { agencyId: true, docKey: true, status: true },
      }),
      this.prisma.agencyOnboardingBank.findMany({
        where: { agencyId: { in: agencyIds } }, select: { agencyId: true, accountType: true, accountNumber: true },
      }),
      this.lastProgressAt(agencyIds),
    ]);

    const aMap = new Map(agencies.map((a) => [a.id, a]));
    const eMap = new Map(emps.map((e) => [e.id, e.name]));
    const dMap = new Map<string, { docKey: string; status: string }[]>();
    for (const d of docs) dMap.set(d.agencyId, [...(dMap.get(d.agencyId) ?? []), d]);
    const bMap = new Map(banks.map((b) => [b.agencyId, b]));

    const now = new Date();
    let items = rows.flatMap((r) => {
      const agency = aMap.get(r.agencyId);
      if (!agency) return [];
      const summary = this.summaryOf(
        agency as never, dMap.get(r.agencyId) ?? [], bMap.get(r.agencyId) ?? null, this.checklistOf(r),
      );
      const status = computeStatus(r.completedAt, lastMap.get(r.agencyId) ?? null, now);
      const phase = r.completedAt ? 7 : currentPhase(summary);
      return [{
        id: r.id,
        agencyId: r.agencyId,
        agencyName: agency.name,
        agencyCode: agency.code,
        employeeId: r.employeeId,
        employeeName: r.employeeId ? eMap.get(r.employeeId) ?? '' : '',
        status,
        phase,
        phaseName: ONBOARDING_PHASES.find((p) => p.no === phase)?.name ?? '',
        done: summary.done,
        total: summary.total,
        pct: summary.pct,
        nextAction: summary.outstanding[0]?.label ?? 'All mandatory items complete',
        lastActivityAt: lastMap.get(r.agencyId) ?? null,
        completedAt: r.completedAt,
      }];
    });

    const stats = {
      total: items.length,
      new: items.filter((i) => i.status === 'new').length,
      in_progress: items.filter((i) => i.status === 'in_progress').length,
      waiting_agency: items.filter((i) => i.status === 'waiting_agency').length,
      need_attention: items.filter((i) => i.status === 'need_attention').length,
      completed: items.filter((i) => i.status === 'completed').length,
    };

    if (opts.status) items = items.filter((i) => i.status === opts.status);
    if (opts.sellerId) items = items.filter((i) => i.employeeId === opts.sellerId);
    if (opts.phase) items = items.filter((i) => String(i.phase) === opts.phase);
    if (opts.q) {
      const q = opts.q.toLowerCase();
      items = items.filter((i) =>
        i.agencyName.toLowerCase().includes(q) ||
        i.agencyCode.toLowerCase().includes(q) ||
        i.employeeName.toLowerCase().includes(q));
    }

    return { stats, items, can: capabilities(actor) };
  }

  /** agency ที่ยังไม่มี onboarding — ใช้ในกล่อง Start Onboarding */
  async startable(q?: string) {
    const existing = await this.prisma.agencyOnboardingPhase.findMany({ select: { agencyId: true } });
    const skip = existing.map((e) => e.agencyId);
    return this.prisma.agency.findMany({
      where: {
        id: { notIn: skip.length ? skip : ['-'] },
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { code: { contains: q, mode: 'insensitive' as const } }] } : {}),
      },
      select: { id: true, code: true, name: true, province: true },
      orderBy: { name: 'asc' },
      take: 30,
    });
  }

  // ── detail ───────────────────────────────────────────────────
  async detail(actor: OnboardingActor, agencyId: string) {
    const agency = await this.loadAgency(agencyId);
    const { row, docs, bank, agreement } = await this.loadParts(agencyId);
    const checklist = this.checklistOf(row);
    const summary = this.summaryOf(agency, docs, bank, checklist);
    const lastMap = await this.lastProgressAt([agencyId]);
    const status: OnboardingStatus = computeStatus(row?.completedAt, lastMap.get(agencyId) ?? null);
    const seller = row?.employeeId
      ? await this.prisma.employee.findUnique({ where: { id: row.employeeId }, select: { id: true, name: true } })
      : null;

    const docMap = new Map(docs.map((d) => [d.docKey, d]));
    const verifierIds = docs.map((d) => d.verifiedById).filter(Boolean) as string[];
    const uploaderIds = docs.map((d) => d.uploadedById).filter(Boolean) as string[];
    const people = await this.prisma.user.findMany({
      where: { id: { in: [...new Set([...verifierIds, ...uploaderIds])] } },
      select: { id: true, name: true },
    });
    const pMap = new Map(people.map((p) => [p.id, p.name]));

    return {
      agency,
      started: !!row,
      status,
      phase: row?.completedAt ? 7 : currentPhase(summary),
      phases: ONBOARDING_PHASES,
      lastActivityAt: lastMap.get(agencyId) ?? null,
      completedAt: row?.completedAt ?? null,
      seller,
      data: (row?.data ?? {}) as Record<string, unknown>,
      checklist: CHECKLIST_ITEMS.map((it) => ({
        ...it,
        done: !!checklist[it.key]?.done,
        doneAt: checklist[it.key]?.at ?? null,
      })),
      documents: ONBOARDING_DOCS.map((d) => {
        const rec = docMap.get(d.key);
        return {
          ...d,
          status: rec?.status ?? 'missing',
          fileName: rec?.fileName ?? null,
          hasFile: !!rec?.filePath,
          uploadedBy: rec?.uploadedById ? pMap.get(rec.uploadedById) ?? '' : '',
          uploadedAt: rec?.uploadedAt ?? null,
          verifiedBy: rec?.verifiedById ? pMap.get(rec.verifiedById) ?? '' : '',
          verifiedAt: rec?.verifiedAt ?? null,
          verifyNote: rec?.verifyNote ?? null,
          // คนอัปกับคนยืนยันต้องคนละคน — ให้ frontend disable ปุ่มไว้ด้วย
          canVerify: can(actor, 'verifyDocument') && !!rec?.filePath && rec?.uploadedById !== actor.userId,
        };
      }),
      bank: bank
        ? { ...bank, accountNumber: can(actor, 'verifyBank') ? bank.accountNumber : maskAccount(bank.accountNumber) }
        : null,
      agreement,
      mandatory: summary,
      /** ปุ่ม Complete Onboarding — server ตรวจซ้ำอีกครั้งตอนกด */
      canComplete: can(actor, 'complete') && summary.outstanding.length === 0 && !row?.completedAt,
      can: capabilities(actor),
      role: actor.role,
    };
  }

  async auditTrail(agencyId: string, limit = 200) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entity: ONBOARDING_ENTITY, entityId: agencyId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 500),
      select: { id: true, createdAt: true, metadata: true, user: { select: { name: true } } },
    });
    return rows.map((r) => {
      const m = (r.metadata ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        at: r.createdAt,
        who: r.user?.name ?? 'System',
        role: String(m.role ?? ''),
        kind: String(m.kind ?? 'changed'),
        field: String(m.field ?? ''),
        before: m.before ?? null,
        after: m.after ?? null,
      };
    });
  }

  // ── writes ───────────────────────────────────────────────────
  async start(actor: OnboardingActor, agencyId: string, employeeId?: string) {
    assertCan(actor, 'reassign', 'start an onboarding');
    const row = await this.ensureRow(agencyId, actor);
    if (employeeId) await this.assignSeller(actor, agencyId, employeeId);
    return { id: row.id, agencyId };
  }

  /**
   * #activity-overhaul — "New Agency" automation. A seller who records a New Agency visit / plan has,
   * in the same breath, found an agency the system does not know yet. This makes the rest follow:
   *   1. match an EXISTING agency by phone (last 8 digits) or name — never create a duplicate;
   *   2. otherwise create the Agency from what was typed (name, phone, contact, how they heard of us);
   *   3. put it on the Onboarding list (idempotent — `agency_onboarding_phases` is unique per agency);
   *   4. assign the seller as account manager when nobody is yet;
   *   5. create ONE open onboarding plan (a `new_agency` visit plan) for the follow-up date.
   * Calling it again with the same name/phone changes nothing (that is the idempotency guarantee).
   * It deliberately does not go through AgencyService.create(): that enforces the full agency profile
   * (items 3-6), which a brand-new prospect cannot satisfy yet — the Onboarding checklist collects it.
   */
  async ensureNewAgency(
    actor: OnboardingActor,
    input: {
      name: string; phone?: string | null; contactName?: string | null; heardChannels?: string[];
      sellerEmployeeId?: string | null; followUpAt?: Date | null; note?: string | null;
    },
  ) {
    const name = String(input.name ?? '').replace(/\s+/g, ' ').trim();
    if (!name) throw new BadRequestException('Please enter the new agency name');
    const digits = String(input.phone ?? '').replace(/\D/g, '');
    const tail = digits.length >= 6 ? digits.slice(-8) : null;

    // 1 — match (phone first: a name can be spelled many ways, a phone number cannot)
    let agency = tail
      ? await this.prisma.agency.findFirst({ where: { phone: { contains: tail } }, select: { id: true, name: true, phone: true } })
      : null;
    if (!agency) {
      agency = await this.prisma.agency.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true, name: true, phone: true } });
    }

    // 2 — create when nothing matches
    let created = false;
    if (!agency) {
      const code = `AG${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 90 + 10)}`;
      const row = await this.prisma.agency.create({
        data: {
          code, name, phone: str(input.phone), ownerName: str(input.contactName),
          isNewAgency: true, pipelineStage: 'onboarding', source: 'New Agency visit',
          tags: input.heardChannels?.length ? `Heard via: ${input.heardChannels.join(', ')}` : undefined,
          addedById: actor.userId,
        } as never,
        select: { id: true, name: true, phone: true },
      });
      agency = row; created = true;
      await this.prisma.auditLog.create({
        data: { userId: actor.userId, action: 'create', entity: 'agency', entityId: row.id, metadata: { after: { name: row.name, code }, via: 'new_agency_visit' } },
      }).catch(() => null);
    } else if (!agency.phone && str(input.phone)) {
      await this.prisma.agency.update({ where: { id: agency.id }, data: { phone: str(input.phone) } }).catch(() => null); // fill a blank, never overwrite
    }

    // 3 + 4 — onboarding row (idempotent) and account manager
    const before = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId: agency.id }, select: { id: true, employeeId: true } });
    const row = await this.ensureRow(agency.id, actor);
    if (input.sellerEmployeeId && !(before?.employeeId ?? row.employeeId)) {
      await this.prisma.agencyOnboardingPhase.update({ where: { agencyId: agency.id }, data: { employeeId: input.sellerEmployeeId } }).catch(() => null);
    }

    // 5 — one open onboarding plan
    let planId: string | null = null;
    const employeeId = input.sellerEmployeeId ?? before?.employeeId ?? actor.employeeId ?? null;
    if (employeeId) {
      const open = await this.prisma.visitPlan.findFirst({
        where: { agencyId: agency.id, activityKind: 'new_agency', status: { notIn: ['done', 'cancelled'] as never } },
        select: { id: true },
      });
      if (open) planId = open.id;
      else {
        const when = input.followUpAt ?? new Date(Date.now() + 24 * 3600 * 1000);
        const plan = await this.prisma.visitPlan.create({
          data: {
            agencyId: agency.id, employeeId, planDate: new Date(when.toISOString().slice(0, 10)),
            actionType: 'New Agency Onboarding', activityKind: 'new_agency', workflowTemplate: 'routine_visit',
            purpose: ['new_project'], note: input.note ?? 'Onboard the new agency — collect profile, documents and agreement',
          } as never,
          select: { id: true },
        });
        planId = plan.id;
      }
    }
    return { agencyId: agency.id, agencyName: agency.name, agencyCreated: created, onboardingStarted: !before, planId };
  }

  async assignSeller(actor: OnboardingActor, agencyId: string, employeeId: string | null) {
    assertCan(actor, 'reassign', 'assign the account manager');
    const row = await this.ensureRow(agencyId, actor);
    const before = row.employeeId
      ? (await this.prisma.employee.findUnique({ where: { id: row.employeeId }, select: { name: true } }))?.name ?? null
      : null;
    let after: string | null = null;
    if (employeeId) {
      const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true } });
      if (!emp) throw new NotFoundException('Employee not found');
      after = emp.name;
    }
    await this.prisma.agencyOnboardingPhase.update({ where: { agencyId }, data: { employeeId } });
    // เปลี่ยนผู้ดูแลไม่รีเซ็ตตัวนับ Waiting Agency — บันทึกไว้ใน log อย่างเดียว
    await this.logEvent(actor, agencyId, 'assigned', 'Assigned Seller', before, after);
    return this.detail(actor, agencyId);
  }

  /** ติ๊ก/ปลดติ๊ก checklist — หนึ่งในสองเหตุการณ์ที่รีเซ็ตตัวนับ Waiting Agency */
  async toggleChecklist(actor: OnboardingActor, agencyId: string, key: string, done: boolean) {
    if (!CHECKLIST_KEYS.has(key)) throw new BadRequestException('Unknown checklist item');
    const item = CHECKLIST_ITEMS.find((i) => i.key === key)!;
    assertCan(actor, capForPhase(item.phase), `change Phase ${item.phase} items`);

    const row = await this.ensureRow(agencyId, actor);
    if (row.completedAt) throw new BadRequestException('This onboarding is completed and can no longer be edited');

    const checklist = this.checklistOf(row);
    checklist[key] = done ? { done: true, at: new Date().toISOString(), by: actor.userId } : { done: false };
    await this.prisma.agencyOnboardingPhase.update({
      where: { agencyId }, data: { checklist: checklist as unknown as Prisma.InputJsonValue },
    });
    await this.logChecklistEvent(actor, agencyId, item.label, done);
    return this.detail(actor, agencyId);
  }

  /** บันทึกฟอร์มของเฟส — ไม่รีเซ็ตตัวนับ (แก้ข้อความในฟอร์มไม่นับว่าคืบหน้า) */
  async savePhaseData(actor: OnboardingActor, agencyId: string, phase: number, patch: Record<string, unknown>) {
    if (!ONBOARDING_PHASES.some((p) => p.no === phase)) throw new BadRequestException('Unknown phase');
    assertCan(actor, capForPhase(phase), `edit Phase ${phase}`);
    const row = await this.ensureRow(agencyId, actor);
    if (row.completedAt) throw new BadRequestException('This onboarding is completed and can no longer be edited');

    const data = ((row.data ?? {}) as Record<string, Record<string, unknown>>) || {};
    const key = `phase${phase}`;
    data[key] = { ...(data[key] ?? {}), ...patch };
    await this.prisma.agencyOnboardingPhase.update({
      where: { agencyId }, data: { data: data as unknown as Prisma.InputJsonValue },
    });
    return this.detail(actor, agencyId);
  }

  /** อัปโหลดเอกสาร — หนึ่งในสองเหตุการณ์ที่รีเซ็ตตัวนับ Waiting Agency */
  async recordUpload(
    actor: OnboardingActor, agencyId: string, docKey: string,
    file: { path: string; name: string },
  ) {
    if (!DOC_KEYS.has(docKey)) throw new BadRequestException('Unknown document');
    assertCan(actor, 'uploadDocument', 'upload onboarding documents');
    await this.ensureRow(agencyId, actor);

    const before = await this.prisma.agencyOnboardingDocument.findUnique({
      where: { agencyId_docKey: { agencyId, docKey } },
    });
    const data = {
      status: 'under_review', filePath: file.path, fileName: file.name,
      uploadedById: actor.userId, uploadedAt: new Date(),
      // อัปใหม่ล้างผลการยืนยันเดิม — ของเก่ายังอยู่ครบใน audit log
      verifiedById: null, verifiedAt: null, verifyNote: null,
    };
    await this.prisma.agencyOnboardingDocument.upsert({
      where: { agencyId_docKey: { agencyId, docKey } },
      create: { agencyId, docKey, ...data },
      update: data,
    });
    const label = ONBOARDING_DOCS.find((d) => d.key === docKey)?.label ?? docKey;
    await this.logEvent(actor, agencyId, 'uploaded', `Document · ${label}`, before?.status ?? 'Missing', 'Under Review');
    return this.detail(actor, agencyId);
  }

  /**
   * ยืนยัน/ปฏิเสธเอกสาร — คนอัปโหลดกับคนกด Verified ต้องคนละคน
   * Seller อัปได้ แต่ยืนยันเองไม่ได้
   */
  async verifyDocument(
    actor: OnboardingActor, agencyId: string, docKey: string,
    body: { status: 'verified' | 'rejected'; note?: string },
  ) {
    if (!DOC_KEYS.has(docKey)) throw new BadRequestException('Unknown document');
    if (body.status !== 'verified' && body.status !== 'rejected') {
      throw new BadRequestException('status must be verified or rejected');
    }
    assertCan(actor, 'verifyDocument', 'verify onboarding documents');

    const doc = await this.prisma.agencyOnboardingDocument.findUnique({
      where: { agencyId_docKey: { agencyId, docKey } },
    });
    if (!doc?.filePath) throw new BadRequestException('Upload the document before verifying it');
    if (doc.uploadedById && doc.uploadedById === actor.userId) {
      throw new ForbiddenException('The person who uploaded a document cannot verify it — ask a second reviewer');
    }

    await this.prisma.agencyOnboardingDocument.update({
      where: { agencyId_docKey: { agencyId, docKey } },
      data: {
        status: body.status, verifiedById: actor.userId, verifiedAt: new Date(),
        verifyNote: str(body.note),
      },
    });
    const label = ONBOARDING_DOCS.find((d) => d.key === docKey)?.label ?? docKey;
    await this.logEvent(
      actor, agencyId, body.status === 'verified' ? 'verified' : 'rejected',
      `Document · ${label}`, doc.status,
      body.status === 'verified' ? 'Verified' : `Rejected${str(body.note) ? ` — ${str(body.note)}` : ''}`,
    );
    return this.detail(actor, agencyId);
  }

  /** ข้อมูลบัญชีธนาคาร — แก้ได้เฉพาะ System Admin */
  async saveBank(
    actor: OnboardingActor, agencyId: string,
    body: { accountType?: string; bankName?: string; accountName?: string; accountNumber?: string },
  ) {
    assertCan(actor, 'editBank', 'edit bank information');
    if (body.accountType && !(BANK_ACCOUNT_TYPES as readonly string[]).includes(body.accountType)) {
      throw new BadRequestException('accountType must be company or owner_personal');
    }
    await this.ensureRow(agencyId, actor);
    const before = await this.prisma.agencyOnboardingBank.findUnique({ where: { agencyId } });
    const data = {
      accountType: body.accountType !== undefined ? str(body.accountType) : before?.accountType ?? null,
      bankName: body.bankName !== undefined ? str(body.bankName) : before?.bankName ?? null,
      accountName: body.accountName !== undefined ? str(body.accountName) : before?.accountName ?? null,
      accountNumber: body.accountNumber !== undefined ? str(body.accountNumber) : before?.accountNumber ?? null,
      updatedById: actor.userId,
      // แก้ข้อมูลแล้วผลการยืนยันเดิมใช้ไม่ได้ ต้องยืนยันใหม่
      verifiedById: null, verifiedAt: null,
    };
    await this.prisma.agencyOnboardingBank.upsert({
      where: { agencyId }, create: { agencyId, ...data }, update: data,
    });
    // ไม่บันทึกเลขบัญชีเต็มลง log — เก็บเฉพาะว่ามีการเปลี่ยน
    if (before?.accountType !== data.accountType) {
      await this.logEvent(actor, agencyId, 'changed', 'Bank Account Type', before?.accountType ?? null, data.accountType);
    }
    if (before?.accountNumber !== data.accountNumber) {
      await this.logEvent(actor, agencyId, 'changed', 'Bank Account Number',
        maskAccount(before?.accountNumber ?? null), maskAccount(data.accountNumber));
    }
    return this.detail(actor, agencyId);
  }

  /** Agency Support ยืนยันบัญชีได้ แต่แก้เลขบัญชีไม่ได้ */
  async verifyBank(actor: OnboardingActor, agencyId: string) {
    assertCan(actor, 'verifyBank', 'verify bank information');
    const bank = await this.prisma.agencyOnboardingBank.findUnique({ where: { agencyId } });
    if (!bank?.accountNumber) throw new BadRequestException('Bank information is not complete yet');
    if (bank.updatedById && bank.updatedById === actor.userId) {
      throw new ForbiddenException('The person who entered the bank details cannot verify them');
    }
    await this.prisma.agencyOnboardingBank.update({
      where: { agencyId }, data: { verifiedById: actor.userId, verifiedAt: new Date() },
    });
    await this.logEvent(actor, agencyId, 'verified', 'Bank Information', 'Under Review', 'Verified');
    return this.detail(actor, agencyId);
  }

  async saveAgreement(
    actor: OnboardingActor, agencyId: string,
    body: { stage?: AgreementStage; file?: { path: string; name: string } },
  ) {
    assertCan(actor, 'editAgreement', 'change the agreement');
    if (body.stage && !(AGREEMENT_STAGES as readonly string[]).includes(body.stage)) {
      throw new BadRequestException('Unknown agreement stage');
    }
    await this.ensureRow(agencyId, actor);
    const before = await this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } });

    const data: Prisma.AgencyOnboardingAgreementUncheckedCreateInput = { agencyId };
    if (body.stage) data.stage = body.stage;
    if (body.file) {
      data.filePath = body.file.path;
      data.fileName = body.file.name;
      data.uploadedById = actor.userId;
      data.uploadedAt = new Date();
    }
    const { agencyId: _omit, ...update } = data;
    await this.prisma.agencyOnboardingAgreement.upsert({
      where: { agencyId }, create: data, update,
    });

    if (body.file) {
      await this.logEvent(actor, agencyId, 'uploaded', 'Signed Agency Agreement',
        before?.fileName ?? null, body.file.name);
    }
    if (body.stage && body.stage !== before?.stage) {
      await this.logEvent(actor, agencyId, 'changed', 'Agreement Status',
        stageLabel(before?.stage), stageLabel(body.stage));
    }
    return this.detail(actor, agencyId);
  }

  async verifyAgreement(actor: OnboardingActor, agencyId: string) {
    assertCan(actor, 'verifyAgreement', 'verify the agreement');
    const ag = await this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } });
    if (!ag?.filePath) throw new BadRequestException('Upload the signed agreement before verifying it');
    if (ag.uploadedById && ag.uploadedById === actor.userId) {
      throw new ForbiddenException('The person who uploaded the agreement cannot verify it');
    }
    await this.prisma.agencyOnboardingAgreement.update({
      where: { agencyId }, data: { stage: 'signed', verifiedById: actor.userId, verifiedAt: new Date() },
    });
    await this.logEvent(actor, agencyId, 'verified', 'Agreement', stageLabel(ag.stage), 'Signed · Verified');
    return this.detail(actor, agencyId);
  }

  async addActivity(
    actor: OnboardingActor, agencyId: string,
    body: { type: string; notes?: string; customerName?: string; value?: number; nextFollowUp?: string },
  ) {
    assertCan(actor, 'editActivity', 'add agency activities');
    if (!str(body.type)) throw new BadRequestException('Activity type is required');
    await this.ensureRow(agencyId, actor);
    await this.prisma.agencyOnboardingActivity.create({
      data: {
        agencyId, type: String(body.type), notes: str(body.notes), customerName: str(body.customerName),
        value: body.value === undefined || body.value === null ? null : new Prisma.Decimal(body.value),
        nextFollowUp: body.nextFollowUp ? new Date(body.nextFollowUp) : null,
        createdById: actor.userId,
      },
    });
    return this.activities(agencyId);
  }

  async activities(agencyId: string) {
    const rows = await this.prisma.agencyOnboardingActivity.findMany({
      where: { agencyId }, orderBy: { createdAt: 'desc' }, take: 100,
    });
    const ids = rows.map((r) => r.createdById).filter(Boolean) as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      value: r.value === null ? null : Number(r.value),
      createdByName: r.createdById ? uMap.get(r.createdById) ?? '' : '',
    }));
  }

  /**
   * ปิดงาน — ระบบคำนวณความพร้อมเอง ผู้ใช้กดปิดเองไม่ได้ถ้ารายการบังคับยังไม่ครบ
   * ตรวจฝั่ง server ด้วย ไม่ใช่แค่ disable ปุ่มในหน้าเว็บ
   */
  async complete(actor: OnboardingActor, agencyId: string) {
    assertCan(actor, 'complete', 'complete an onboarding');
    const row = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    if (!row) throw new NotFoundException('Onboarding has not started');
    if (row.completedAt) throw new BadRequestException('This onboarding is already completed');

    const agency = await this.loadAgency(agencyId);
    const { docs, bank } = await this.loadParts(agencyId);
    const summary = this.summaryOf(agency, docs, bank, this.checklistOf(row));
    if (summary.outstanding.length) {
      throw new BadRequestException(
        `${summary.outstanding.length} mandatory item(s) still outstanding: ` +
        summary.outstanding.slice(0, 5).map((i) => i.label).join(', ') +
        (summary.outstanding.length > 5 ? '…' : ''),
      );
    }

    await this.prisma.agencyOnboardingPhase.update({
      where: { agencyId }, data: { completedAt: new Date(), completedById: actor.userId },
    });
    // onboarding เสร็จ → agency เป็น ACTIVE (เหมือน flow เดิม)
    await this.prisma.agency
      .update({ where: { id: agencyId }, data: { status: 'active', pipelineStage: 'active' } })
      .catch(() => {});
    await this.logEvent(actor, agencyId, 'completed', 'Onboarding', 'In Progress', 'Completed');
    return this.detail(actor, agencyId);
  }

  /** path ของไฟล์เอกสาร — ใช้ตอนดาวน์โหลด (กันเดา path) */
  async filePathOf(agencyId: string, docKey: string): Promise<{ path: string; name: string }> {
    if (docKey === 'signed_agreement') {
      const ag = await this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } });
      if (!ag?.filePath) throw new NotFoundException('File not found');
      return { path: ag.filePath, name: ag.fileName ?? 'agreement' };
    }
    const doc = await this.prisma.agencyOnboardingDocument.findUnique({
      where: { agencyId_docKey: { agencyId, docKey } },
    });
    if (!doc?.filePath) throw new NotFoundException('File not found');
    return { path: doc.filePath, name: doc.fileName ?? docKey };
  }
}

// ── helpers ────────────────────────────────────────────────────
/** เฟสไหนใช้สิทธิ์อะไร — ตรงกับตารางสิทธิ์ 13 พื้นที่ */
function capForPhase(phase: number) {
  switch (phase) {
    case 1: return 'editProfile' as const;
    case 2: return 'editCommunication' as const;
    case 3: return 'editVenio' as const;
    case 4: return 'editMarketing' as const;
    case 5: return 'editAgreement' as const;
    case 6: return 'editMaterials' as const;
    default: return 'editActivity' as const;
  }
}

function stageLabel(stage?: string | null): string {
  const map: Record<string, string> = {
    not_started: 'Not Started', sent_support: 'Sent to Agency Support',
    preparing: 'Preparing Agreement', waiting_signature: 'Waiting Signature', signed: 'Signed',
  };
  return stage ? map[stage] ?? stage : 'Not Started';
}

/** เลขบัญชีเป็นข้อมูลการเงิน — โชว์/บันทึกเฉพาะ 4 ตัวท้าย */
function maskAccount(v: string | null): string | null {
  if (!v) return null;
  const digits = v.replace(/\D/g, '');
  return digits.length <= 4 ? '••••' : `••••${digits.slice(-4)}`;
}

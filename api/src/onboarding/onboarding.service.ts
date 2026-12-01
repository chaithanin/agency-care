import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

// Checklist ขั้นตอน 2-17 (ตาม GTG Onboarding Automation Workflow) — ปิดงานไม่ได้จนครบทุกข้อ
export const ONBOARD_ITEMS: { key: string; label: string; phase: string; role: string }[] = [
  { key: 'open_profile', label: 'Open agency profile to start recording', phase: 'A · Setup', role: 'Seller / Support' },
  { key: 'meet', label: 'Meet the agency and learn what they do', phase: 'B · Meeting', role: 'Seller' },
  { key: 'company_info', label: 'Collect company name, address & website', phase: 'B · Meeting', role: 'Seller' },
  { key: 'what_sell', label: 'Find out what they sell now', phase: 'B · Meeting', role: 'Seller' },
  { key: 'units_month', label: 'Find out units sold per month', phase: 'B · Meeting', role: 'Seller' },
  { key: 'work_plan', label: 'Agree a work plan', phase: 'B · Meeting', role: 'Seller' },
  { key: 'excite_gtg', label: 'Excite them about GTG (company / location / services)', phase: 'B · Meeting', role: 'Seller / Closer' },
  { key: 'show_projects', label: 'Show them the project(s)', phase: 'B · Meeting', role: 'Seller / Closer' },
  { key: 'sign_appt', label: 'Set the appointment to sign the agreement', phase: 'B · Meeting', role: 'Seller' },
  { key: 'upload_info', label: 'Upload & record ALL information collected', phase: 'C · Record', role: 'Seller' },
  { key: 'agency_report', label: 'Write the Agency Report', phase: 'C · Record', role: 'Seller' },
  { key: 'line_group', label: 'Create the LINE group (agency + GTG team)', phase: 'D · Comms', role: 'Seller / Support' },
  { key: 'send_materials', label: 'Send project photos / videos / links / price list', phase: 'D · Comms', role: 'CRM / Seller' },
  { key: 'thank_you', label: 'Send the thank-you-for-the-meeting message', phase: 'D · Comms', role: 'CRM / Seller' },
  { key: 'collect_docs', label: 'Collect & check agreement documents (DBD, ID, bank book, contacts)', phase: 'E · Agreement', role: 'Support' },
  { key: 'sign_agreement', label: 'Sign the agreement + upload signed copy → set ACTIVE', phase: 'E · Agreement', role: 'Support' },
];

interface Item { key: string; label: string; phase: string; role: string; done: boolean; doneAt?: string | null; doneById?: string | null }

@Injectable()
export class OnboardingService {
  constructor(private prisma: PrismaService, @Optional() private audit?: AuditService) {}

  /**
   * History (owner, 2026-12-01). These two legacy routes write the same `agency_onboardings` row
   * the Onboarding page reads, so they record under the same entity and agency id, in the shape
   * that page's trail reads (kind / field / before / after). `resets: false` on purpose: the
   * Waiting Agency counter counts only the new module's progress events. Fire-and-forget.
   */
  private audited(userId: string | undefined, action: 'create' | 'update', agencyId: string, field: string, before: unknown, after: unknown) {
    if (!userId) return;
    void this.audit?.log(userId, action, 'agency_onboarding', agencyId, {
      kind: action === 'create' ? 'created' : 'changed', field, before, after, resets: false,
    })?.catch(() => {});
  }

  private freshItems(): Item[] {
    return ONBOARD_ITEMS.map((i) => ({ ...i, done: false, doneAt: null, doneById: null }));
  }

  // สร้าง onboarding ให้ agency (idempotent) — เรียกตอน assign seller ให้ agency ใหม่
  async start(agencyId: string, employeeId?: string, createdById?: string) {
    const existing = await this.prisma.agencyOnboarding.findUnique({ where: { agencyId } });
    if (existing) return existing;
    const agency = await this.prisma.agency.findUnique({ where: { id: agencyId } });
    if (!agency) throw new NotFoundException('Agency not found');
    const created = await this.prisma.agencyOnboarding.create({
      data: {
        agencyId, employeeId: employeeId ?? null, createdById: createdById ?? null,
        status: 'open', items: this.freshItems() as unknown as Prisma.InputJsonValue,
      },
    });
    this.audited(createdById, 'create', agencyId, 'Onboarding', null, 'Started');
    return created;
  }

  async get(agencyId: string) {
    return this.prisma.agencyOnboarding.findUnique({ where: { agencyId } });
  }

  // ติ๊ก/ยกเลิกติ๊ก 1 ข้อ — ถ้าครบทุกข้อ ปิดงาน + set agency ACTIVE
  async toggleItem(agencyId: string, key: string, done: boolean, userId?: string) {
    const ob = await this.prisma.agencyOnboarding.findUnique({ where: { agencyId } });
    if (!ob) throw new NotFoundException('Onboarding has not started');
    const items = (ob.items as unknown as Item[]).map((it) =>
      it.key === key ? { ...it, done, doneAt: done ? new Date().toISOString() : null, doneById: done ? userId ?? null : null } : it,
    );
    const allDone = items.every((it) => it.done);
    const status = allDone ? 'completed' : 'open';
    const updated = await this.prisma.agencyOnboarding.update({
      where: { agencyId },
      data: {
        items: items as unknown as Prisma.InputJsonValue,
        status,
        completedAt: allDone ? new Date() : null,
      },
    });
    const label = ONBOARD_ITEMS.find((i) => i.key === key)?.label ?? key;
    this.audited(userId, 'update', agencyId, `Checklist · ${label}`, done ? 'Not done' : 'Done', done ? 'Done' : 'Not done');
    if (allDone) {
      // onboarding เสร็จ → agency เป็น ACTIVE
      await this.prisma.agency.update({ where: { id: agencyId }, data: { status: 'active', pipelineStage: 'active' } }).catch(() => {});
    }
    return updated;
  }

  // รายการ onboarding ทั้งหมด (dashboard ผู้จัดการ) พร้อม progress
  async list(status?: string) {
    const rows = await this.prisma.agencyOnboarding.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
    });
    const agencyIds = rows.map((r) => r.agencyId);
    const empIds = rows.map((r) => r.employeeId).filter(Boolean) as string[];
    const [agencies, emps] = await Promise.all([
      this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } }),
      this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }),
    ]);
    const aMap = new Map(agencies.map((a) => [a.id, a]));
    const eMap = new Map(emps.map((e) => [e.id, e.name]));
    return rows.map((r) => {
      const items = r.items as unknown as Item[];
      const done = items.filter((i) => i.done).length;
      return {
        id: r.id, agencyId: r.agencyId, status: r.status,
        agencyName: aMap.get(r.agencyId)?.name ?? '', agencyCode: aMap.get(r.agencyId)?.code ?? '',
        employeeName: r.employeeId ? eMap.get(r.employeeId) ?? '' : '',
        done, total: items.length, pct: Math.round((done / items.length) * 100),
        completedAt: r.completedAt, createdAt: r.createdAt,
      };
    });
  }
}

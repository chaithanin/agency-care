import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { RegulationService } from '../../src/regulation/regulation.service';
import { RegulationController } from '../../src/regulation/regulation.controller';
import { ROLES_KEY } from '../../src/auth/guards';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RequestUser } from '../../src/common/current-user.decorator';

/**
 * Rules & Regulations — the four summary cards open the list behind their number (owner, 2026-11-30).
 *
 * The owner's screen: "1 Documents", "13 People still to acknowledge", "17 of 30 People who
 * acknowledged", "57% Compliance rate". Pressing a number did nothing; the owner wants to press it
 * and see the documents, the people, and the acknowledgement history behind it.
 *
 * What this pins:
 *   1. The lists returned by GET /regulations/dashboard/detail have EXACTLY the lengths the cards
 *      print — on the owner's figures, and on a fixture with two documents, a person who
 *      acknowledged only one of them, an acknowledgement from someone outside the audience, and a
 *      draft-only document.
 *   2. The rule for the partial person is kept as it was: the unit is a (person, document) pair,
 *      so they are one acknowledged pair AND one pending pair — not "acknowledged", not "pending".
 *   3. Two things that made a list impossible to reconcile are fixed, with the negative case:
 *      a draft-only document is no longer counted under "with a published version", and an ack
 *      from outside a document's audience no longer inflates "x of y".
 *   4. Days pending are Bangkok calendar days.
 *   5. Only the people who can see the cards today can open the lists (same @Roles, same author
 *      check in the service); a staff account is refused.
 *   6. The page makes each card a real button that opens the list, with an empty state.
 */

const AUTHOR = { id: 'u-manager', role: 'manager' } as unknown as RequestUser;
const STAFF = { id: 'u-staff', role: 'staff' } as unknown as RequestUser;
const NOW = new Date('2026-11-30T03:00:00.000Z'); // 10:00 in Bangkok

type Reg = { id: string; title: string; docNumber?: string | null; category: string; audienceType: string; audienceUserIds: string[]; versions: unknown[] };
type Ack = { versionId: string; userId: string; ackedAt: Date | null };

function serviceWith(regs: Reg[], acks: Ack[]) {
  const prisma = {
    regulation: { findMany: jest.fn().mockResolvedValue(regs) },
    regulationAck: {
      findMany: jest.fn(async ({ where }: { where: { versionId: { in: string[] } } }) =>
        acks.filter((a) => where.versionId.in.includes(a.versionId))),
    },
    user: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => id !== 'ghost').map((id) => ({ id, name: `Name ${id}` }))),
    },
    employee: { findMany: jest.fn().mockRejectedValue(new Error('audience should not hit the db')) },
  } as unknown as PrismaService;
  return new RegulationService(prisma, null as never, null as never, null as never, null as never, null as never, null as never, null as never);
}

const ver = (id: string, version: number, publishedAt: string | null) => ({
  id, version, status: 'published', publishedAt: publishedAt ? new Date(publishedAt) : null, effectiveDate: new Date('2026-11-01T00:00:00Z'),
});
const people = (n: number, prefix = 'user') => Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`);

/** Every card figure, recomputed from nothing but the lists. */
function fromLists(d: Awaited<ReturnType<RegulationService['dashboardDetail']>>) {
  const total = d.acknowledged.length + d.pending.length;
  return {
    totalDocuments: d.documents.length,
    audienceTotal: total,
    completed: d.acknowledged.length,
    pendingAcknowledgement: d.pending.length,
    complianceRate: total ? Math.round((d.acknowledged.length / total) * 100) : 0,
  };
}

describe('Rules & Regulations — each card opens a list that adds up to it', () => {
  it("the owner's screen: 1 document, 17 of 30, 13 pending, 57% — and the lists have exactly those lengths", async () => {
    const audience = people(30);
    const regs: Reg[] = [{ id: 'reg-1', title: 'Code of Conduct', docNumber: 'COC-01', category: 'code_of_conduct', audienceType: 'user', audienceUserIds: audience, versions: [ver('v1', 2, '2026-11-20T02:00:00Z')] }];
    const acks: Ack[] = audience.slice(0, 17).map((u, i) => ({ versionId: 'v1', userId: u, ackedAt: new Date(Date.UTC(2026, 10, 21, i)) }));
    const svc = serviceWith(regs, acks);

    const cards = await svc.dashboard(AUTHOR);
    const detail = await svc.dashboardDetail(AUTHOR, NOW);
    expect(cards).toEqual({ totalDocuments: 1, audienceTotal: 30, completed: 17, pendingAcknowledgement: 13, complianceRate: 57 });
    expect(fromLists(detail)).toEqual(cards);
    // The compliance breakdown is per document, and its rows sum to the card.
    expect(detail.documents).toEqual([expect.objectContaining({ id: 'reg-1', docNumber: 'COC-01', currentVersion: 2, audience: 30, acknowledged: 17, pending: 13, rate: 57 })]);
    // History carries what was acknowledged and when, newest first.
    expect(detail.acknowledged[0]).toEqual(expect.objectContaining({ name: 'Name user-17', title: 'Code of Conduct', version: 2, ackedAt: new Date(Date.UTC(2026, 10, 21, 16)) }));
  });

  describe('two documents, a partial person, an outsider, a draft', () => {
    // Doc A → user-1..4. Doc B → user-1..2. user-1 acknowledged both; user-2 acknowledged A only
    // (the partial person); user-3 acknowledged A; user-4 nothing. "outsider" acknowledged B
    // without being in its audience. Doc C has no published version.
    const regs: Reg[] = [
      { id: 'A', title: 'Doc A', category: 'hr_policy', audienceType: 'user', audienceUserIds: ['user-1', 'user-2', 'user-3', 'user-4'], versions: [ver('vA', 1, '2026-11-27T16:30:00Z')] },
      { id: 'B', title: 'Doc B', category: 'sales_sop', audienceType: 'user', audienceUserIds: ['user-1', 'user-2', 'user-2'], versions: [ver('vB', 3, '2026-11-27T18:00:00Z')] },
      { id: 'C', title: 'Draft only', category: 'other', audienceType: 'user', audienceUserIds: ['user-1'], versions: [] },
    ];
    const acks: Ack[] = [
      { versionId: 'vA', userId: 'user-1', ackedAt: new Date('2026-11-28T01:00:00Z') },
      { versionId: 'vB', userId: 'user-1', ackedAt: new Date('2026-11-28T02:00:00Z') },
      { versionId: 'vA', userId: 'user-2', ackedAt: new Date('2026-11-28T03:00:00Z') },
      { versionId: 'vA', userId: 'user-3', ackedAt: new Date('2026-11-29T03:00:00Z') },
      { versionId: 'vA', userId: 'user-4', ackedAt: null }, // opened, never acknowledged = a read row
      { versionId: 'vB', userId: 'outsider', ackedAt: new Date('2026-11-28T04:00:00Z') },
    ];

    it('card figures equal list lengths exactly', async () => {
      const svc = serviceWith(regs, acks);
      const cards = await svc.dashboard(AUTHOR);
      const detail = await svc.dashboardDetail(AUTHOR, NOW);
      expect(cards).toEqual({ totalDocuments: 2, audienceTotal: 6, completed: 4, pendingAcknowledgement: 2, complianceRate: 67 });
      expect(fromLists(detail)).toEqual(cards);
      // and the per-document rows add up to the same totals
      expect(detail.documents.reduce((s, d) => s + d.acknowledged, 0)).toBe(cards.completed);
      expect(detail.documents.reduce((s, d) => s + d.pending, 0)).toBe(cards.pendingAcknowledgement);
      expect(detail.documents.reduce((s, d) => s + d.audience, 0)).toBe(cards.audienceTotal);
    });

    it('the partial person counts once on each side — the rule the cards have always used', async () => {
      const detail = await serviceWith(regs, acks).dashboardDetail(AUTHOR, NOW);
      expect(detail.acknowledged.filter((p) => p.userId === 'user-2').map((p) => p.title)).toEqual(['Doc A']);
      expect(detail.pending.filter((p) => p.userId === 'user-2').map((p) => p.title)).toEqual(['Doc B']);
      // NEGATIVE: someone who acknowledged everything is never in the pending list.
      expect(detail.pending.some((p) => p.userId === 'user-1')).toBe(false);
    });

    it('NEGATIVE — a read without an acknowledgement is pending, not acknowledged', async () => {
      const detail = await serviceWith(regs, acks).dashboardDetail(AUTHOR, NOW);
      expect(detail.acknowledged.some((p) => p.userId === 'user-4')).toBe(false);
      expect(detail.pending.some((p) => p.userId === 'user-4' && p.title === 'Doc A')).toBe(true);
    });

    it('NEGATIVE — an ack from outside the audience is not counted (it made "x of y" exceed y)', async () => {
      const svc = serviceWith(regs, acks);
      const detail = await svc.dashboardDetail(AUTHOR, NOW);
      expect(detail.acknowledged.some((p) => p.userId === 'outsider')).toBe(false);
      expect((await svc.dashboard(AUTHOR)).completed).toBe(4); // the old arithmetic said 5
    });

    it('NEGATIVE — a draft-only document is not in the Documents list or count', async () => {
      const detail = await serviceWith(regs, acks).dashboardDetail(AUTHOR, NOW);
      expect(detail.documents.map((d) => d.id)).toEqual(['A', 'B']);
      expect(detail.totalDocuments).toBe(2);
    });

    it('a person listed twice in an audience is one pair, not two', async () => {
      const detail = await serviceWith(regs, acks).dashboardDetail(AUTHOR, NOW);
      expect(detail.documents.find((d) => d.id === 'B')!.audience).toBe(2);
    });

    it('days pending are Bangkok calendar days', async () => {
      const detail = await serviceWith(regs, acks).dashboardDetail(AUTHOR, NOW);
      // A was published 23:30 on 27 Nov Bangkok; B at 01:00 on 28 Nov Bangkok (both 27 Nov in UTC).
      expect(detail.pending.find((p) => p.title === 'Doc A')!.daysPending).toBe(3);
      expect(detail.pending.find((p) => p.title === 'Doc B')!.daysPending).toBe(2);
    });
  });

  it('everyone acknowledged → the pending list is empty and the rate is 100%', async () => {
    const regs: Reg[] = [{ id: 'A', title: 'Doc A', category: 'other', audienceType: 'user', audienceUserIds: ['user-1', 'ghost'], versions: [ver('vA', 1, null)] }];
    const acks: Ack[] = [
      { versionId: 'vA', userId: 'user-1', ackedAt: new Date('2026-11-28T01:00:00Z') },
      { versionId: 'vA', userId: 'ghost', ackedAt: new Date('2026-11-28T02:00:00Z') },
    ];
    const detail = await serviceWith(regs, acks).dashboardDetail(AUTHOR, NOW);
    expect(detail.pending).toEqual([]);
    expect(detail.complianceRate).toBe(100);
    // A user row that no longer exists still counts, under a placeholder name, so the list still adds up.
    expect(detail.acknowledged.find((p) => p.userId === 'ghost')!.name).toBe('Unknown user');
  });

  it('nothing published → empty lists and zeros, no division by zero', async () => {
    const detail = await serviceWith([], []).dashboardDetail(AUTHOR, NOW);
    expect(fromLists(detail)).toEqual({ totalDocuments: 0, audienceTotal: 0, completed: 0, pendingAcknowledgement: 0, complianceRate: 0 });
  });
});

describe('who can open the lists — the same people who can see the cards', () => {
  it('a staff account is refused by the service', async () => {
    await expect(serviceWith([], []).dashboardDetail(STAFF, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    // and, as today, by the card endpoint too
    await expect(serviceWith([], []).dashboard(STAFF)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('HR by department (role staff) passes, as it does for the cards', async () => {
    const hrStaff = { id: 'u-hr', role: 'staff', deptCode: 'HR' } as unknown as RequestUser;
    await expect(serviceWith([], []).dashboardDetail(hrStaff, NOW)).resolves.toBeDefined();
  });

  it('the detail route carries exactly the @Roles of the dashboard route', () => {
    const proto = RegulationController.prototype;
    const cards = Reflect.getMetadata(ROLES_KEY, proto.dashboard);
    const detail = Reflect.getMetadata(ROLES_KEY, proto.dashboardDetail);
    expect(cards).toEqual(['admin', 'super_admin', 'manager', 'hr']);
    expect(detail).toEqual(cards);
  });
});

describe('the page — each card is a button that opens its list', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../../web/src/pages/RegulationsPage.tsx'), 'utf8');

  it('the four cards are ButtonBase buttons wired to a view', () => {
    for (const view of ['documents', 'pending', 'acknowledged', 'rate']) {
      expect(src).toContain(`onClick={() => setStatsView('${view}')}`);
    }
    const kpi = src.slice(src.indexOf('function Kpi('), src.indexOf('\n}\n', src.indexOf('function Kpi(')));
    expect(kpi).toContain('<ButtonBase');
    expect(kpi).toContain('onClick={onClick}');
    // NEGATIVE: onClick is required, so a card that opens nothing does not compile.
    expect(kpi).not.toMatch(/onClick\?:/);
    expect(src.match(/<Kpi\b/g)).toHaveLength(4);
  });

  it('the lists come from the detail endpoint and dates are shown in Bangkok time', () => {
    expect(src).toContain("'/regulations/dashboard/detail'");
    expect(src).toContain('BUSINESS_TIME_ZONE');
  });

  it('has the empty states', () => {
    expect(src).toContain('Everyone has acknowledged');
    expect(src).toContain('No one has acknowledged yet');
  });
});

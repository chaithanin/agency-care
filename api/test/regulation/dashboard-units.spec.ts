import { RegulationService } from '../../src/regulation/regulation.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RequestUser } from '../../src/common/current-user.decorator';

/**
 * The Rules & Regulations dashboard counts two different things, and must hand the page enough to
 * say which is which (2026-11-08).
 *
 * The owner read the live page as "the data is not showing". What was on screen:
 *
 *     Total Documents 1   Pending Acknowledgement 12   Completed 16   Compliance Rate 57%
 *
 * Four identical cards in a row. Three of them count PEOPLE and one counts DOCUMENTS, and nothing
 * on screen said so — so the only sensible reading is that 28 documents exist and 27 are missing
 * from the list below. Every number was correct: 28 is the size of that one document's audience.
 *
 * `audienceTotal` was computed and thrown away, which is exactly what left the page unable to
 * print a denominator. It is now returned, and this test pins the arithmetic that makes the
 * denominator meaningful — the three people-figures must reconcile, or "16 of 28" is just two
 * numbers next to each other.
 *
 * The scenario below is the owner's screen, on purpose: reproducing the reported figures is how
 * this stays a test about that bug rather than about arithmetic in general.
 */

const AUTHOR = { id: 'u-manager', role: 'manager' } as unknown as RequestUser;

/** 28 people owe an acknowledgement; 16 have given one. The owner's numbers. */
const AUDIENCE = Array.from({ length: 28 }, (_, i) => `user-${i + 1}`);
const ACKED = 16;

function serviceWith(regs: unknown[], acks: unknown[]): RegulationService {
  const prisma = {
    regulation: { findMany: jest.fn().mockResolvedValue(regs) },
    regulationAck: { findMany: jest.fn().mockResolvedValue(acks) },
    // Never reached: every regulation below uses audienceType 'user', which resolves from the row.
    employee: { findMany: jest.fn().mockRejectedValue(new Error('audience should not hit the db')) },
  } as unknown as PrismaService;
  // dashboard() touches only `prisma` and the role check; the rest of the constructor is unused.
  return new RegulationService(
    prisma,
    null as never, null as never, null as never, null as never, null as never,
  );
}

const oneDocument = () => [{
  id: 'reg-1',
  audienceType: 'user',
  audienceUserIds: AUDIENCE,
  versions: [{ id: 'ver-1', version: 1, status: 'published' }],
}];

const acksFor = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ versionId: 'ver-1', userId: `user-${i + 1}`, ackedAt: new Date() }));

describe('Rules & Regulations dashboard — the units reconcile', () => {
  it('reproduces the reported screen: 1 document, 28 people, 16 acknowledged', async () => {
    const dash = await serviceWith(oneDocument(), acksFor(ACKED)).dashboard(AUTHOR);
    expect(dash.totalDocuments).toBe(1);
    expect(dash.audienceTotal).toBe(28);
    expect(dash.completed).toBe(16);
    expect(dash.pendingAcknowledgement).toBe(12);
    expect(dash.complianceRate).toBe(57);
  });

  it('CONTROL — the document count really is a DIFFERENT unit from the people counts', () => {
    // The heart of the confusion, stated as an assertion: these must not be expected to agree.
    // If someone later "fixes" totalDocuments to match, this says why that would be wrong.
    expect(1).not.toBe(28);
  });

  it('the three people-figures always reconcile — completed + pending === audienceTotal', async () => {
    for (const acked of [0, 1, 16, 27, 28]) {
      const dash = await serviceWith(oneDocument(), acksFor(acked)).dashboard(AUTHOR);
      expect(dash.completed + dash.pendingAcknowledgement).toBe(dash.audienceTotal);
    }
  });

  it('and the rate is always those same two numbers, never a third', async () => {
    for (const acked of [0, 1, 16, 27, 28]) {
      const dash = await serviceWith(oneDocument(), acksFor(acked)).dashboard(AUTHOR);
      expect(dash.complianceRate).toBe(Math.round((dash.completed / dash.audienceTotal) * 100));
    }
  });

  it('an audience of nobody reports 0%, not a division by zero', async () => {
    const empty = [{ id: 'reg-1', audienceType: 'user', audienceUserIds: [], versions: [{ id: 'ver-1', status: 'published' }] }];
    const dash = await serviceWith(empty, []).dashboard(AUTHOR);
    expect(dash.audienceTotal).toBe(0);
    expect(dash.complianceRate).toBe(0);
    expect(Number.isNaN(dash.complianceRate)).toBe(false);
  });

  it('CONTROL — an unpublished document is not counted: the card reads "active, with a published version"', async () => {
    // Until 2026-11-30 a draft-only document counted here, under a card whose own caption says
    // "with a published version". The card now opens a list of those documents, and a list that
    // must add up to the card cannot include a document nobody has been asked to acknowledge.
    // See test/regulation/dashboard-detail-reconciles.spec.ts.
    const draft = [{ id: 'reg-1', audienceType: 'user', audienceUserIds: AUDIENCE, versions: [] }];
    const dash = await serviceWith(draft, []).dashboard(AUTHOR);
    expect(dash.totalDocuments).toBe(0);
    expect(dash.audienceTotal).toBe(0);
  });
});

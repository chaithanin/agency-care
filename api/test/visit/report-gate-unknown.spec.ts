import 'reflect-metadata';
import { VisitService } from '../../src/visit/visit.service';

/**
 * A gate must not refuse work on the strength of a query that failed (2026-10-06).
 *
 * The mandatory report gate counts a plan's conversation logs:
 *
 *     const convCount = await this.prisma.conversationLog.count(...).catch(() => 0);
 *     ... ok: !!plan.report?.conversation?.trim() || convCount > 0
 *
 * and `assertReportComplete` throws REPORT_INCOMPLETE when an item is not ok. So a transient
 * database error made the gate assert "missing: Conversation" at someone who had logged one, and
 * NOTHING THEY DID COULD CLEAR IT — the only fix was for the database to come back. The same shape
 * appeared twice more: the progress calculation showed a finished step as undone, and
 * `requireConversation` did `if (n === 0) throw`, so a failed count threw immediately.
 *
 * `null` now means "could not tell" and is kept apart from `0`. Unknown fails OPEN on that item:
 * this gate is a data-quality check, not a security control, and letting one report through
 * unlogged is a smaller harm than refusing real work over an error the person cannot fix. It warns,
 * so it is not silent either.
 */

const anything = () => new Proxy({}, { get: () => async () => undefined }) as never;

/** A plan with nothing filled in, so every gate item except the one under test is "missing". */
const bareplan = {
  id: 'p1',
  report: null,
  checkin: null,
  workPhotos: [],
  outcome: null,
  nextActionType: null,
  workflowTemplate: 'visit_agency',
};

const build = (conversationCount: () => Promise<number>, plan: Record<string, unknown> = bareplan) => {
  const prisma = {
    visitPlan: { findUnique: async () => plan },
    conversationLog: { count: conversationCount },
  };
  const svc = new VisitService(prisma as never, anything(), anything(), anything());
  return svc;
};

describe('the report gate when the conversation count cannot be read', () => {
  it('does NOT list Conversation as missing', async () => {
    const svc = build(async () => { throw new Error('connection terminated'); });
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'conversation')?.ok).toBe(true);
  });

  it('still lists the items that really are missing', async () => {
    // Failing open on one item must not wave the rest through.
    const svc = build(async () => { throw new Error('connection terminated'); });
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'summary')?.ok).toBe(false);
    expect(st.items.find((i) => i.key === 'nextAction')?.ok).toBe(false);
    expect(st.complete).toBe(false);
  });

  it('marks the conversation item ok, which is what stops the block', async () => {
    const svc = build(async () => { throw new Error('connection terminated'); });
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'conversation')?.ok).toBe(true);
  });
});

describe('a real zero is still a real zero', () => {
  it('lists Conversation as missing when the count genuinely returns 0', async () => {
    // The point of separating null from 0: the gate must keep working.
    const svc = build(async () => 0);
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'conversation')?.ok).toBe(false);
  });

  it('is satisfied by a logged conversation', async () => {
    const svc = build(async () => 1);
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'conversation')?.ok).toBe(true);
  });

  it('is satisfied by the conversation written into the report instead', async () => {
    const svc = build(async () => 0, {
      ...bareplan,
      report: { summary: 'went well', conversation: 'discussed the price list' },
    });
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'conversation')?.ok).toBe(true);
    expect(st.items.find((i) => i.key === 'summary')?.ok).toBe(true);
  });

  it('treats whitespace in the report field as not written', async () => {
    const svc = build(async () => 0, { ...bareplan, report: { summary: 'x', conversation: '   ' } });
    const st = await svc.reportStatus('p1');
    expect(st.items.find((i) => i.key === 'conversation')?.ok).toBe(false);
  });
});

describe('the labels this plan actually produces', () => {
  it('uses the guided labels, because an unknown workflowTemplate falls back to routine_visit', () => {
    // `visit_agency` is not a WORKFLOW_TEMPLATES key, so templateFor() returns 'routine_visit',
    // which is guided: "Conversation" is relabelled "Result / Next Action" and the separate
    // "Result (Outcome)" item is dropped. Asserting on item KEYS above rather than labels keeps
    // these tests about the gate instead of about the wording.
    return (async () => {
      const svc = build(async () => 0);
      const st = await svc.reportStatus('p1');
      expect(st.items.map((i) => i.key)).toEqual(['summary', 'conversation', 'nextAction']);
      expect(st.missing).toEqual(['Meeting Summary', 'Result / Next Action', 'Next Action']);
    })();
  });
});

describe('a complete report still passes', () => {
  it('reports complete when everything is there', async () => {
    const svc = build(async () => 2, {
      ...bareplan,
      report: { summary: 'went well', conversation: 'discussed pricing' },
      outcome: 'interested',
      nextActionType: 'follow_up',
    });
    const st = await svc.reportStatus('p1');
    expect(st.missing).toEqual([]);
    expect(st.complete).toBe(true);
  });
});

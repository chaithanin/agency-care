import * as fs from 'fs';
import * as path from 'path';

/**
 * The regression the pure rules cannot catch: the service writing to the DATABASE by lead again.
 *
 * `dealToSync` can be perfectly correct while the `updateMany` beneath it still matches every deal
 * of the customer, which is precisely the bug (one visit about one unit moved the other unit's deal
 * too). This pins the write, not the decision.
 */
const SERVICE = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src', 'office-visit', 'office-visit.service.ts'),
  'utf8',
);

const syncMethod = (() => {
  const start = SERVICE.indexOf('private async moveLinkedDealByReportStatus(');
  expect(start).toBeGreaterThan(-1);
  const rest = SERVICE.slice(start + 1);
  const next = /\n {2}(?:private |public )?(?:async )?\w+\(/.exec(rest);
  expect(next).not.toBeNull();
  return rest.slice(0, next!.index);
})();

describe('an office visit moves ONE deal', () => {
  it('the write targets a deal id, never the lead', () => {
    const write = syncMethod.slice(syncMethod.indexOf('booking.updateMany'));
    expect(write).toMatch(/where: \{ id: target\.dealId, deletedAt: null \}/);
    expect(write).not.toMatch(/leadId/);
  });

  it('it asks the shared rule which deal, rather than deciding inline', () => {
    expect(syncMethod).toMatch(/dealToSync\(visit\?\.bookingId, leadDeals\.map/);
  });

  it('an ambiguous customer moves nothing and returns a message', () => {
    expect(syncMethod).toMatch(/if \(target\.kind === 'ambiguous'\)/);
    const branch = syncMethod.slice(syncMethod.indexOf("target.kind === 'ambiguous'"));
    const beforeWrite = branch.slice(0, branch.indexOf('booking.updateMany'));
    expect(beforeWrite).toMatch(/return ambiguityMessage/);
  });

  it('the move is written to the deal\'s own audit log, so the card says what moved it', () => {
    expect(syncMethod).toMatch(/this\.audit\.log\(userId, 'update', 'deal', target\.dealId/);
    expect(syncMethod).toMatch(/note: syncAuditNote\(visit\?\.visitNo/);
  });

  it('and only when the stage actually changed', () => {
    expect(syncMethod).toMatch(/if \(before\?\.status !== stage\)/);
  });
});

describe('the caller is told when nothing moved', () => {
  it('both create and update pass the visit in and keep the note', () => {
    expect(SERVICE).toMatch(/dealSyncNote = await this\.moveLinkedDealByReportStatus\(leadId, dto\.reportStatus, created, userId\)/);
    expect(SERVICE).toMatch(/dealSyncNote = await this\.moveLinkedDealByReportStatus\(leadId, reportStatus, updated, userId\)/);
  });

  it('and both return it on the row', () => {
    expect(SERVICE.match(/return \{ \.\.\.\(await this\.decorate\(\[(?:created|updated)\]\)\)\[0\], dealSyncNote \}/g))
      .toHaveLength(2);
  });
});

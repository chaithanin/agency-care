import {
  LEGACY_STAGES, MERGED_STAGE, RS_TO_STAGE, bucketForStage, needsSubStatus, normaliseStageFilter,
  reportStatusForStage, stageForReportStatus, subStatusForReportStatus,
} from './report-status-stage';

/**
 * The Migration sheet's warning: if the stage alone decides the report column, Holding and
 * Reservation collapse into one and the Lead Status report quietly changes its numbers with no
 * error anywhere. These tests are what stops that happening.
 */
describe('bucketForStage — Holding and Reservation stay two report columns', () => {
  it('splits the merged stage by sub status', () => {
    expect(bucketForStage(MERGED_STAGE, 'holding')).toBe('holding');
    expect(bucketForStage(MERGED_STAGE, 'reservation')).toBe('reservation');
  });

  it('refuses to guess when the merged stage has no sub status', () => {
    expect(bucketForStage(MERGED_STAGE)).toBeNull();
    expect(bucketForStage(MERGED_STAGE, null)).toBeNull();
    expect(bucketForStage(MERGED_STAGE, 'nonsense')).toBeNull();
  });

  it('still resolves rows left on the retired stages', () => {
    expect(bucketForStage('holding')).toBe('holding');
    expect(bucketForStage('reserve')).toBe('reservation');
  });

  it('leaves every other stage exactly as it was', () => {
    expect(bucketForStage('open')).toBe('open');
    expect(bucketForStage('first_follow_up')).toBe('followUp1');
    expect(bucketForStage('fourth_follow_up')).toBe('followUp4');
    expect(bucketForStage('completed')).toBe('closedDeals');
    expect(bucketForStage('cancelled')).toBe('cancelled');
    expect(bucketForStage('missed')).toBe('missed');
    expect(bucketForStage(null)).toBeNull();
    expect(bucketForStage('not_a_stage')).toBeNull();
  });
});

describe('report status ↔ stage', () => {
  it('sends both Holding and Reservation to the merged stage', () => {
    expect(stageForReportStatus('holding')).toBe(MERGED_STAGE);
    expect(stageForReportStatus('reservation')).toBe(MERGED_STAGE);
    expect(subStatusForReportStatus('holding')).toBe('holding');
    expect(subStatusForReportStatus('reservation')).toBe('reservation');
    expect(subStatusForReportStatus('open')).toBeNull();
  });

  it('comes back with the sub status, and asks rather than guessing without one', () => {
    expect(reportStatusForStage(MERGED_STAGE, 'reservation')).toBe('reservation');
    expect(reportStatusForStage(MERGED_STAGE, 'holding')).toBe('holding');
    expect(reportStatusForStage(MERGED_STAGE)).toBeNull();
    expect(reportStatusForStage('missed')).toBe('missed');
  });

  it('round-trips every report status through its stage', () => {
    for (const rs of Object.keys(RS_TO_STAGE)) {
      const stage = RS_TO_STAGE[rs];
      const back = reportStatusForStage(stage, subStatusForReportStatus(rs));
      expect(back).toBe(rs);
    }
  });

  it('no longer carries the dead closed_deal key', () => {
    expect(RS_TO_STAGE.closed_deal).toBeUndefined();
  });
});

describe('old values keep working (bookmarks, saved filters, agency-mobile)', () => {
  it('translates ?status=holding and ?status=reserve', () => {
    expect(normaliseStageFilter('holding')).toEqual({ stage: MERGED_STAGE, subStatus: 'holding' });
    expect(normaliseStageFilter('reserve')).toEqual({ stage: MERGED_STAGE, subStatus: 'reservation' });
    expect(LEGACY_STAGES.holding.subStatus).toBe('holding');
  });

  it('passes any other value through untouched', () => {
    expect(normaliseStageFilter('open')).toEqual({ stage: 'open' });
    expect(normaliseStageFilter('')).toBeNull();
    expect(normaliseStageFilter(null)).toBeNull();
  });
});

describe('needsSubStatus', () => {
  it('is true only for the merged stage', () => {
    expect(needsSubStatus(MERGED_STAGE)).toBe(true);
    expect(needsSubStatus('open')).toBe(false);
    expect(needsSubStatus(null)).toBe(false);
  });
});

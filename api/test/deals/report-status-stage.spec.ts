import 'reflect-metadata';
import { RS_TO_STAGE, STAGE_TO_BUCKET, STAGE_TO_REPORT_STATUS, bucketForStage, stageForReportStatus, reportStatusForStage } from '../../src/common/report-status-stage';

/**
 * 4th Follow-up capability — mapping unit tests.
 * fourth_follow_up must map to the followUp4 report bucket (DealStage → bucket) and round-trip as a
 * report-status → stage value, while every previously accepted mapping stays exactly as before.
 */
describe('report-status-stage — fourth_follow_up mapping', () => {
  it('bucketForStage(fourth_follow_up) === followUp4', () => {
    expect(bucketForStage('fourth_follow_up')).toBe('followUp4');
    expect(STAGE_TO_BUCKET.fourth_follow_up).toBe('followUp4');
  });

  it('stageForReportStatus(fourth_follow_up) === fourth_follow_up', () => {
    expect(stageForReportStatus('fourth_follow_up')).toBe('fourth_follow_up');
    expect(RS_TO_STAGE.fourth_follow_up).toBe('fourth_follow_up');
  });

  it('existing DealStage → bucket mappings remain unchanged', () => {
    expect(STAGE_TO_BUCKET).toMatchObject({
      holding: 'holding',
      reserve: 'reservation',
      open: 'open',
      first_follow_up: 'followUp1',
      second_follow_up: 'followUp2',
      third_follow_up: 'followUp3',
      missed: 'missed',
      completed: 'closedDeals',
      cancelled: 'cancelled',
    });
  });

  it('existing report-status → stage mappings remain unchanged', () => {
    expect(RS_TO_STAGE).toMatchObject({
      holding: 'holding',
      reservation: 'reserve',
      open: 'open',
      first_follow_up: 'first_follow_up',
      second_follow_up: 'second_follow_up',
      third_follow_up: 'third_follow_up',
      missed: 'missed',
      closed_deal: 'completed',
      completed: 'completed',
      cancelled: 'cancelled',
    });
  });

  it('unknown stage/status still returns null (no accidental catch-all)', () => {
    expect(bucketForStage('nope')).toBeNull();
    expect(bucketForStage(null)).toBeNull();
    expect(stageForReportStatus('nope')).toBeNull();
    expect(stageForReportStatus(undefined)).toBeNull();
  });

  it('reportStatusForStage is the reverse of RS_TO_STAGE (stage → report status)', () => {
    expect(reportStatusForStage('fourth_follow_up')).toBe('fourth_follow_up');
    expect(reportStatusForStage('holding')).toBe('holding');
    expect(reportStatusForStage('reserve')).toBe('reservation'); // mirrors RS_TO_STAGE.reservation = 'reserve'
    expect(reportStatusForStage('completed')).toBe('completed');
    expect(reportStatusForStage('cancelled')).toBe('cancelled');
    expect(reportStatusForStage('nope')).toBeNull();
    expect(reportStatusForStage(null)).toBeNull();
  });

  it('STAGE_TO_REPORT_STATUS round-trips through RS_TO_STAGE for every active stage', () => {
    for (const [stage, rs] of Object.entries(STAGE_TO_REPORT_STATUS)) {
      expect(RS_TO_STAGE[rs]).toBe(stage); // stage → reportStatus → stage is stable
    }
  });
});

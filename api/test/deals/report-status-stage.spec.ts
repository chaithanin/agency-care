import 'reflect-metadata';
import {
  MERGED_STAGE, RS_TO_STAGE, STAGE_TO_BUCKET, STAGE_TO_REPORT_STATUS,
  bucketForStage, reportStatusForStage, stageForReportStatus, subStatusForReportStatus,
} from '../../src/common/report-status-stage';

/**
 * Report status ↔ Kanban stage mapping.
 *
 * Updated 2026-09-29: since Phase 1 (live 19 Sep) Holding and Reservation are ONE stage,
 * `holding_reservation`, and which of the two a deal is lives in its sub status. The old stage keys
 * `holding` / `reserve` still resolve for old rows and links. `closed_deal` was removed on purpose
 * in Phase 1 — nothing writes it.
 */
describe('report-status-stage — mappings', () => {
  it('bucketForStage(fourth_follow_up) === followUp4', () => {
    expect(bucketForStage('fourth_follow_up')).toBe('followUp4');
    expect(STAGE_TO_BUCKET.fourth_follow_up).toBe('followUp4');
  });

  it('stageForReportStatus(fourth_follow_up) === fourth_follow_up', () => {
    expect(stageForReportStatus('fourth_follow_up')).toBe('fourth_follow_up');
    expect(RS_TO_STAGE.fourth_follow_up).toBe('fourth_follow_up');
  });

  it('stage → report bucket; the old holding/reserve keys still resolve', () => {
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

  it('the merged stage takes its report column from the sub status, and never guesses', () => {
    expect(bucketForStage(MERGED_STAGE, 'holding')).toBe('holding');
    expect(bucketForStage(MERGED_STAGE, 'reservation')).toBe('reservation');
    expect(bucketForStage(MERGED_STAGE)).toBeNull();
    expect(bucketForStage(MERGED_STAGE, 'nope')).toBeNull();
  });

  it('report status → stage: Holding and Reservation both land on the merged stage', () => {
    expect(RS_TO_STAGE).toEqual({
      holding: MERGED_STAGE,
      reservation: MERGED_STAGE,
      open: 'open',
      first_follow_up: 'first_follow_up',
      second_follow_up: 'second_follow_up',
      third_follow_up: 'third_follow_up',
      fourth_follow_up: 'fourth_follow_up',
      missed: 'missed',
      completed: 'completed',
      cancelled: 'cancelled',
    });
  });

  it('…and keep which of the two they were as the sub status', () => {
    expect(subStatusForReportStatus('holding')).toBe('holding');
    expect(subStatusForReportStatus('reservation')).toBe('reservation');
    expect(subStatusForReportStatus('open')).toBeNull();
  });

  it('closed_deal is gone on purpose', () => {
    expect(RS_TO_STAGE.closed_deal).toBeUndefined();
    expect(stageForReportStatus('closed_deal')).toBeNull();
  });

  it('unknown stage/status still returns null (no accidental catch-all)', () => {
    expect(bucketForStage('nope')).toBeNull();
    expect(bucketForStage(null)).toBeNull();
    expect(stageForReportStatus('nope')).toBeNull();
    expect(stageForReportStatus(undefined)).toBeNull();
  });

  it('reportStatusForStage: stage (+ sub status when merged) → report status', () => {
    expect(reportStatusForStage('fourth_follow_up')).toBe('fourth_follow_up');
    expect(reportStatusForStage('holding')).toBe('holding');       // legacy row
    expect(reportStatusForStage('reserve')).toBe('reservation');   // legacy row
    expect(reportStatusForStage(MERGED_STAGE, 'holding')).toBe('holding');
    expect(reportStatusForStage(MERGED_STAGE, 'reservation')).toBe('reservation');
    expect(reportStatusForStage(MERGED_STAGE)).toBeNull();          // asks instead of picking a side
    expect(reportStatusForStage('completed')).toBe('completed');
    expect(reportStatusForStage('cancelled')).toBe('cancelled');
    expect(reportStatusForStage('nope')).toBeNull();
    expect(reportStatusForStage(null)).toBeNull();
  });

  it('every stage round-trips: stage → report status → stage (old keys land on the merged stage)', () => {
    for (const [stage, rs] of Object.entries(STAGE_TO_REPORT_STATUS)) {
      const expected = stage === 'holding' || stage === 'reserve' ? MERGED_STAGE : stage;
      expect(RS_TO_STAGE[rs]).toBe(expected);
    }
  });
});
